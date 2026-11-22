export const geminiModelName = 'gemini-3.1-flash-lite';

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

export async function requestGeminiJson({
  apiKey, instructions, parts, responseSchema, fetcher = fetch, timeout = 9_000,
}: {
  apiKey: string;
  instructions: string;
  parts: Part[];
  responseSchema: object;
  fetcher?: typeof fetch;
  timeout?: number;
}): Promise<unknown> {
  const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${geminiModelName}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instructions }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 256,
        responseMimeType: 'application/json',
        responseJsonSchema: responseSchema,
        thinkingConfig: { thinkingLevel: 'minimal' },
      },
    }),
    signal: AbortSignal.timeout(timeout),
  });
  if (!response.ok) throw new Error('Gemini request failed');
  const reply = await response.json() as {
    candidates?: { content?: { parts?: { thought?: boolean; text?: string }[] } }[];
  };
  const rendered = reply.candidates?.[0]?.content?.parts
    ?.filter(part => !part.thought)
    .map(part => part.text ?? '')
    .join('');
  return JSON.parse(rendered || 'null') as unknown;
}
