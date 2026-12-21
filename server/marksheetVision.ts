import { GoogleGenAI } from '@google/genai';
import type { DetectedMarkCell, DetectedMarkRow, DetectedMarksheetPayload } from '../src/utils/emptyMarksheet.ts';

export const ALLOWED_MARKSHEET_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export interface MarksheetVisionStudentInput {
  id: string;
  rollNo: string;
  fullName: string;
  section?: string;
}

export interface MarksheetVisionSubjectInput {
  name: string;
  maxScore: number | null;
}

export interface DetectMarksheetInput {
  imageBase64: string;
  mimeType: string;
  classLabel: string;
  sheetTitle?: string;
  students: MarksheetVisionStudentInput[];
  subjects: MarksheetVisionSubjectInput[];
}

export class MarksheetVisionError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

function stripDataUrlPrefix(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function buildDetectionSchema() {
  return {
    type: 'object',
    properties: {
      detectedTitle: { type: 'string' },
      detectedMaxMarks: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            subject: { type: 'string' },
            maxScore: { type: ['number', 'null'] },
          },
          required: ['subject', 'maxScore'],
        },
      },
      rows: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            rollNo: { type: 'string' },
            section: { type: 'string' },
            studentName: { type: 'string' },
            studentId: { type: 'string' },
            marks: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  subject: { type: 'string' },
                  rawText: { type: 'string' },
                  score: { type: ['number', 'null'] },
                  maxScore: { type: ['number', 'null'] },
                  confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
                  status: { type: 'string', enum: ['numeric', 'absent', 'blank', 'unclear'] },
                },
                required: ['subject', 'rawText', 'score', 'maxScore', 'confidence', 'status'],
              },
            },
          },
          required: ['rollNo', 'studentName', 'marks'],
        },
      },
      notes: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: ['rows'],
  };
}

function parseAiErrorMessage(err: unknown): MarksheetVisionError {
  if (err instanceof MarksheetVisionError) return err;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const upper = rawMessage.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('PERMISSION_DENIED') || upper.includes('401') || upper.includes('403')) {
    return new MarksheetVisionError(
      'AI mark detection key is invalid or unauthorized. Please check GEMINI_API_KEY in Settings > Secrets.',
      403
    );
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA') || upper.includes('429')) {
    return new MarksheetVisionError(
      'AI mark detection quota was reached. Please wait a moment and try again, or check your Gemini API quota.',
      429
    );
  }
  return new MarksheetVisionError(
    `AI mark detection failed: ${rawMessage.slice(0, 220)}`,
    502
  );
}

export async function detectHandwrittenMarksheet(
  input: DetectMarksheetInput
): Promise<DetectedMarksheetPayload> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new MarksheetVisionError(
      'AI mark detection is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to scan handwritten sheets.',
      503
    );
  }

  const mimeType = input.mimeType.trim().toLowerCase();
  if (!ALLOWED_MARKSHEET_MIME_TYPES.has(mimeType)) {
    throw new MarksheetVisionError(
      'Unsupported file format. Upload a JPEG, PNG, WebP image or PDF scan.',
      400
    );
  }

  const cleanBase64 = stripDataUrlPrefix(input.imageBase64);
  if (!cleanBase64 || cleanBase64.length < 32) {
    throw new MarksheetVisionError('Uploaded image data is empty or invalid.', 400);
  }

  const approxBytes = Math.floor((cleanBase64.length * 3) / 4);
  if (approxBytes > 8.5 * 1024 * 1024) {
    throw new MarksheetVisionError(
      'File is too large for scanning. Please upload a clearer cropped photo or PDF under 8 MB.',
      413
    );
  }

  if (!Array.isArray(input.subjects) || input.subjects.length === 0) {
    throw new MarksheetVisionError('Select at least one subject before scanning.', 400);
  }

  const rosterText = input.students
    .slice(0, 250)
    .map(
      (s) =>
        `- id="${s.id}" | roll="${s.rollNo || ''}" | section="${s.section || ''}" | name="${s.fullName}"`
    )
    .join('\n');

  const subjectsText = input.subjects
    .slice(0, 40)
    .map((s) => `- "${s.name}" (expected max marks: ${s.maxScore && s.maxScore > 0 ? s.maxScore : 'read from upline'})`)
    .join('\n');

  const prompt = [
    'You are an accurate exam mark sheet reader. Transcribe handwritten marks from the attached filled mark sheet image/PDF.',
    `Target class/section: ${input.classLabel}`,
    input.sheetTitle ? `Expected sheet title: ${input.sheetTitle}` : '',
    '',
    'Expected subjects:',
    subjectsText,
    '',
    'Known student roster (match rows by roll number, section, and name; return exact student id when confident):',
    rosterText || '(No roster provided; read rollNo and studentName as printed.)',
    '',
    'Strict extraction rules:',
    '1. Look for the "Full / Max Marks" upline row right below the subject headers. Extract any printed or handwritten max score per subject into detectedMaxMarks.',
    '2. For every student row with markings, extract each subject cell:',
    '   - If a number is handwritten (integers or decimals like 42.5 or 18/20 — take the numerator 18), set status="numeric", score=<number>, rawText=<what you saw>.',
    '   - If marked "A", "Ab", "Abs", or "Absent", set status="absent", score=null.',
    '   - If the cell is empty, crossed out cleanly without a score, or says "N/A", set status="blank", score=null.',
    '   - If handwriting is illegible, smeared, or ambiguous (e.g. could be 3 or 8), set status="unclear", score=null, confidence="low", rawText=<best guess>.',
    '3. Set confidence="high" only when the digits are crisp and unmistakable; "medium" when slightly messy; "low" when unsure or overwritten.',
    '4. Never invent or guess marks for blank or N/A cells.',
    '5. Copy subject names exactly from the expected subjects list above whenever they match.',
    '6. Put brief helpful warnings in notes (e.g., tilted photo, cut-off row, unreadable header).',
  ]
    .filter(Boolean)
    .join('\n');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const mediaBlock =
    mimeType === 'application/pdf'
      ? ({ type: 'document', mime_type: 'application/pdf', data: cleanBase64 } as const)
      : ({
          type: 'image',
          mime_type: mimeType as 'image/jpeg' | 'image/png' | 'image/webp',
          data: cleanBase64,
        } as const);

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        { type: 'text', text: prompt },
        mediaBlock,
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: buildDetectionSchema(),
      },
      store: false,
    });

    const rawOutput = String(interaction.output_text || '').trim();
    if (!rawOutput) {
      throw new MarksheetVisionError(
        'AI did not return any readable result for this sheet. Please try a clearer, well-lit photo.',
        502
      );
    }

    let parsed: {
      detectedTitle?: string;
      detectedMaxMarks?: Array<{ subject?: string; maxScore?: number | null }>;
      rows?: Array<{
        rollNo?: string;
        section?: string;
        studentName?: string;
        studentId?: string;
        marks?: Array<{
          subject?: string;
          rawText?: string;
          score?: number | null;
          maxScore?: number | null;
          confidence?: string;
          status?: string;
        }>;
      }>;
      notes?: string[];
    };

    try {
      const cleaned = rawOutput.replace(/^```json\s*/i, '').replace(/\s*```$/i, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      throw new MarksheetVisionError(
        'AI returned an unexpected format while reading this sheet. Please try scanning again.',
        502
      );
    }

    const detectedMaxMarksBySubject: Record<string, number | null> = {};
    for (const item of parsed.detectedMaxMarks || []) {
      const subName = String(item.subject || '').trim();
      if (!subName) continue;
      const val = item.maxScore;
      detectedMaxMarksBySubject[subName] =
        typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : null;
    }

    const rows: DetectedMarkRow[] = (parsed.rows || []).map((row) => {
      const marks: DetectedMarkCell[] = (row.marks || []).map((m) => {
        const statusRaw = String(m.status || 'blank').toLowerCase();
        const status: DetectedMarkCell['status'] =
          statusRaw === 'numeric' || statusRaw === 'absent' || statusRaw === 'unclear'
            ? statusRaw
            : 'blank';
        const confRaw = String(m.confidence || 'medium').toLowerCase();
        const confidence: DetectedMarkCell['confidence'] =
          confRaw === 'high' || confRaw === 'low' ? confRaw : 'medium';
        const numericVal =
          typeof m.score === 'number' && Number.isFinite(m.score) ? m.score : null;
        const maxVal =
          typeof m.maxScore === 'number' && Number.isFinite(m.maxScore) && m.maxScore > 0
            ? m.maxScore
            : null;
        return {
          subject: String(m.subject || '').trim(),
          rawText: String(m.rawText || '').trim(),
          score: status === 'numeric' ? numericVal : null,
          maxScore: maxVal,
          confidence,
          status: status === 'numeric' && numericVal === null ? 'unclear' : status,
        };
      });

      return {
        rollNo: String(row.rollNo || '').trim(),
        section: row.section ? String(row.section).trim() : undefined,
        studentName: String(row.studentName || '').trim(),
        studentId: row.studentId ? String(row.studentId).trim() : undefined,
        marks,
      };
    });

    return {
      detectedTitle: parsed.detectedTitle ? String(parsed.detectedTitle).trim() : undefined,
      detectedMaxMarksBySubject,
      rows,
      notes: Array.isArray(parsed.notes)
        ? parsed.notes.map((n) => String(n || '').trim()).filter(Boolean).slice(0, 8)
        : [],
    };
  } catch (err) {
    throw parseAiErrorMessage(err);
  }
}
