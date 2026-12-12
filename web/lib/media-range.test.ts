import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseRange } from './media-range';

const MARKER = 'ISSUE85_RANGE_REGRESSION';
const bytes = Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 251));
let dataDir: string;
let GET: (
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
) => Promise<Response>;

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wac-media-range-'));
  await mkdir(join(dataDir, 'grupo-a', 'audio'), { recursive: true });
  await writeFile(join(dataDir, 'grupo-a', 'audio', 'range.ogg'), bytes);
  vi.stubEnv('WAC_DATA_DIR', dataDir);
  vi.resetModules();
  ({ GET } = await import('@/app/api/media/[...path]/route'));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(dataDir, { recursive: true, force: true });
});

function request(range?: string) {
  return GET(
    new Request('http://localhost/api/media/grupo-a/audio/range.ogg', {
      headers: range === undefined ? undefined : { Range: range },
    }),
    { params: Promise.resolve({ path: ['grupo-a', 'audio', 'range.ogg'] }) },
  );
}

describe('parseRange', () => {
  it.each([
    { range: 'bytes=0-', size: 1000, expected: { start: 0, end: 999 } },
    { range: 'bytes=100-199', size: 1000, expected: { start: 100, end: 199 } },
    { range: 'bytes=-500', size: 1000, expected: { start: 500, end: 999 } },
    { range: 'bytes=0-999999999', size: 1000, expected: { start: 0, end: 999 } },
    { range: 'bytes=-5000', size: 1000, expected: { start: 0, end: 999 } },
  ])('interpreta $range', ({ range, size, expected }) => {
    expect(parseRange(range, size), `${MARKER}: ${range}`).toEqual(expected);
  });

  it.each([
    { range: 'bytes=100-50', size: 1000 },
    { range: 'bytes=1000-', size: 1000 },
    { range: 'bytes=-0', size: 1000 },
    { range: 'bytes=-', size: 1000 },
    { range: 'bytes=0-', size: 0 },
  ])('recusa $range como insatisfatório', ({ range, size }) => {
    expect(parseRange(range, size), `${MARKER}: ${range}`).toBe('unsatisfiable');
  });

  it.each(['bytes=0-99,200-299', 'items=0-10', 'lixo', 'bytes=abc-def'])(
    'ignora $range malformado/multi (200 completo)',
    (range) => {
      expect(parseRange(range, 1000), `${MARKER}: ${range}`).toBe('ignore');
    },
  );
});

describe('media byte ranges', () => {
  it('mantém a resposta completa sem Range', async () => {
    const response = await request();
    expect(response.status, MARKER).toBe(200);
    expect(response.headers.get('Content-Length'), MARKER).toBe('1000');
    expect(response.headers.get('Accept-Ranges'), MARKER).toBe('bytes');
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes), MARKER).toBe(true);
  });

  it.each([
    { range: 'bytes=0-', start: 0, end: 999 },
    { range: 'bytes=-500', start: 500, end: 999 },
    { range: 'bytes=0-999999999', start: 0, end: 999 },
    { range: 'bytes=-5000', start: 0, end: 999 },
  ])('atende $range com os limites corretos', async ({ range, start, end }) => {
    const response = await request(range);
    expect(response.status, `${MARKER}: ${range}`).toBe(206);
    expect(response.headers.get('Content-Range'), `${MARKER}: ${range}`).toBe(
      `bytes ${start}-${end}/1000`,
    );
    expect(response.headers.get('Content-Length'), `${MARKER}: ${range}`).toBe(
      String(end - start + 1),
    );
    expect(
      Buffer.from(await response.arrayBuffer()).equals(bytes.subarray(start, end + 1)),
      `${MARKER}: ${range}`,
    ).toBe(true);
  });

  it.each(['bytes=100-50', 'bytes=1000-', 'bytes=-0'])(
    'recusa %s como insatisfatório',
    async (range) => {
      const response = await request(range);
      expect(response.status, `${MARKER}: ${range}`).toBe(416);
      expect(response.headers.get('Content-Range'), `${MARKER}: ${range}`).toBe('bytes */1000');
    },
  );

  it.each(['bytes=0-99,200-299', 'items=0-10', 'lixo'])(
    'ignora %s e serve o arquivo completo',
    async (range) => {
      const response = await request(range);
      expect(response.status, `${MARKER}: ${range}`).toBe(200);
      expect(response.headers.get('Content-Length'), `${MARKER}: ${range}`).toBe('1000');
      expect(Buffer.from(await response.arrayBuffer()).equals(bytes), MARKER).toBe(true);
    },
  );
});
