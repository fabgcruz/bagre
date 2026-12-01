// Testes de regressão da verificação de JWT — mesma configuração do index.js
// (@fastify/jwt com segredo HS256). Garantem que um bump de dependência
// (fast-jwt, @fastify/jwt) não passe a aceitar token forjado.
// Rodam com `node --test`, sem banco.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Fastify from 'fastify';
import jwt from '@fastify/jwt';

const SECRET = 'test-secret-'.padEnd(48, 'x');
const app = Fastify();

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const hs256 = (header, payload, key) => {
  const data = `${b64(header)}.${b64(payload)}`;
  return `${data}.${crypto.createHmac('sha256', key).update(data).digest('base64url')}`;
};
const now = () => Math.floor(Date.now() / 1000);

async function status(token) {
  const res = await app.inject({
    url: '/protegida',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return res.statusCode;
}

before(async () => {
  await app.register(jwt, { secret: SECRET });
  app.get('/protegida', async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    return { sub: req.user.sub };
  });
  await app.ready();
});

after(() => app.close());

test('aceita token válido emitido pela própria API', async () => {
  const token = app.jwt.sign({ sub: '1', role: 'ADMIN' }, { expiresIn: 60 });
  assert.equal(await status(token), 200);
});

test('recusa requisição sem token', async () => {
  assert.equal(await status(null), 401);
});

test('recusa token assinado com outro segredo', async () => {
  const token = hs256({ alg: 'HS256', typ: 'JWT' }, { sub: '1', role: 'ADMIN' }, 'outro-segredo'.padEnd(48, 'y'));
  assert.equal(await status(token), 401);
});

test('recusa token sem assinatura (alg: none)', async () => {
  const token = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: '1', role: 'ADMIN' })}.`;
  assert.equal(await status(token), 401);
});

test('recusa token expirado', async () => {
  const token = hs256({ alg: 'HS256', typ: 'JWT' }, { sub: '1', exp: now() - 60 }, SECRET);
  assert.equal(await status(token), 401);
});

test('recusa token expirado sem iat (GHSA-x937-hj6v-793p)', async () => {
  const token = hs256({ alg: 'HS256', typ: 'JWT' }, { sub: '1', exp: now() - 3600 }, SECRET);
  assert.equal(await status(token), 401);
  assert.equal(await status(token), 401); // 2ª vez: não pode vir do cache como válido
});

test('recusa payload adulterado (troca de papel)', async () => {
  const [header, , sig] = app.jwt.sign({ sub: '2', role: 'READER' }).split('.');
  const forjado = `${header}.${b64({ sub: '2', role: 'ADMIN' })}.${sig}`;
  assert.equal(await status(forjado), 401);
});
