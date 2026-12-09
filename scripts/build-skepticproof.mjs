import { mkdir, cp } from 'node:fs/promises';
await mkdir('skepticproof-dist', { recursive: true });
for (const name of ['index.html', 'retrospective.html', 'traffic.html', 'css', 'js', 'data']) {
  await cp('skepticproof/' + name, 'skepticproof-dist/' + name, { recursive: true });
}
