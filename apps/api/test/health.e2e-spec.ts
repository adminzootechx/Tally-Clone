import { INestApplication } from '@nestjs/common';
import { createApp, http } from './helpers';

describe('health', () => {
  let app: INestApplication;
  beforeAll(async () => (app = await createApp()));
  afterAll(() => app.close());

  it('GET /api/v1/health', async () => {
    const res = await http(app).get('/api/v1/health').expect(200);
    expect(res.body).toEqual({ data: { status: 'ok', db: 'ok' } });
  });

  it('unknown route -> 404 NOT_FOUND envelope', async () => {
    const res = await http(app).get('/api/v1/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('malformed JSON -> 400 BAD_REQUEST', async () => {
    const res = await http(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{bad')
      .expect(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});
