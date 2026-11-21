import { z } from 'zod';
import { scenarioCase } from '../../../packages/core/src/index.js';

const sourceSegments = ['13 ноября', 'проспекта Алатау', 'проспекта Абая', 'улицы Улугбека', 'объездной дороге'];

export type SourceCheck =
  | { status: 'verified' | 'changed'; checkedAt: string }
  | { status: 'unavailable'; checkedAt: string };

export async function checkOfficialSource(read: typeof fetch = fetch): Promise<SourceCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const response = await read(scenarioCase.source.url, {
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
      headers: { accept: 'text/html', 'accept-language': 'ru' },
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      return { status: 'unavailable', checkedAt };
    }
    const html = await response.text();
    const paragraphs = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
    const match = paragraphs.some(([, paragraph]) => {
      const text = paragraph.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
      return sourceSegments.every(segment => text.includes(segment));
    });
    return { status: match ? 'verified' : 'changed', checkedAt };
  } catch {
    return { status: 'unavailable', checkedAt };
  }
}

export const assessmentInput = z.object({
  caseId: z.literal(scenarioCase.id).optional(),
  scenario: z.enum(['baseline', 'works']),
  maxExtraMeters: z.number().min(0).max(2_000).optional(),
}).strict();

export const assistantInput = assessmentInput.extend({
  kind: z.enum(['criteria', 'review']),
  businessDescription: z.string().trim().min(1).max(600),
});

export const inputErrors = {
  assessment: 'Проверьте сценарий и допустимое удлинение маршрута.',
  assistant: 'Укажите задачу, сценарий и описание бизнеса до 600 знаков.',
};
