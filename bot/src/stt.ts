// Распознавание голосовых: Телеграм отдаёт файл записи по ссылке, OpenAI переводит его в текст.
// Только ключом OpenAI — при любой нейросети для текста (у Claude и Kimi распознавания речи нет).
// Отдельный модуль без сети Таски — чтобы можно было проверить на готовом файле.
import OpenAI from 'openai';
import { TG_API } from './status.ts';

let _client: OpenAI | null = null;
// лениво: без ключа модуль не должен падать при загрузке.
// ⚠️ Без повторов и с пределом в минуту (12.11.2026): повтор отправки записи после ошибки (429 «нет денег»)
//    в пакете openai зависал — человек ждал ответа на голосовое минутами. Проверено на поддельном сервере.
const client = (): OpenAI => (_client ||= new OpenAI({ maxRetries: 0, timeout: 60_000 }));
const STT_MODEL = process.env.AGENT_STT_MODEL || 'gpt-4o-transcribe';
const MAX_BYTES = 20 * 1024 * 1024;   // 20 МБ: длинные записи не тянем, честно скажем об этом

// ⚠️ 05.12.2026: Телеграм отдаёт голосовые как voice/file_N.oga, а OpenAI по расширению отвечает
//    «400 Unsupported file format oga» — бот молчал на голосовые. Внутри обычный OGG/Opus, поэтому
//    .oga и .opus отправляем как .ogg.
export const sttName = (filename: string): string => (filename || 'voice.ogg').replace(/\.(oga|opus)$/i, '.ogg');

export async function transcribeBuffer(data: Uint8Array, filename: string): Promise<string> {
  const file = new File([data as any], sttName(filename), { type: 'application/octet-stream' });
  const r = await client().audio.transcriptions.create({ file: file as any, model: STT_MODEL, language: 'ru' });
  return String((r as { text?: string }).text || '').trim();
}

// file_id из Телеграма → текст. Бросает понятную ошибку, если запись слишком большая или её не отдали.
export async function transcribeTelegramFile(fileId: string, botToken: string): Promise<string> {
  const info = await fetch(`${TG_API}/bot${botToken}/getFile`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ file_id: fileId }),
  }).then((r) => r.json() as Promise<any>);
  if (!info.ok) throw new Error('Телеграм не отдал запись: ' + (info.description || 'причина неизвестна'));
  const size = Number(info.result.file_size || 0);
  if (size > MAX_BYTES) throw new Error('Запись слишком длинная — пришлите покороче или напишите текстом');
  const path = String(info.result.file_path || '');
  const res = await fetch(`${TG_API}/file/bot${botToken}/${path}`);
  if (!res.ok) throw new Error('не удалось скачать запись из Телеграма');
  const buf = new Uint8Array(await res.arrayBuffer());
  const name = path.split('/').pop() || 'voice.ogg';
  return transcribeBuffer(buf, name);
}
