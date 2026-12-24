import { net } from 'electron';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Only the isolated voice smoke's model transport fails. The worker and draft delivery stay real.
if (process.env.WICK_VOICE_SMOKE_MOCK === '1' && process.env.WICK_USER_DATA_DIR) {
  Object.defineProperty(net, 'fetch', { configurable: true, value: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== 'https://api.openai.com') throw new Error('Unexpected voice smoke provider');
    writeFileSync(join(process.env.WICK_USER_DATA_DIR, 'voice-model-status'), '401');
    return Response.json({ error: { message: 'Invalid API key', type: 'invalid_request_error', code: 'invalid_api_key' } }, { status: 401 });
  } });
}
