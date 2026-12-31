import sharp from 'sharp';
import { copyFile, mkdir } from 'node:fs/promises';
await mkdir('static', { recursive: true });
await copyFile('assets/icon.svg', 'static/icon.svg');
for (const size of [192, 512]) {
  await sharp('assets/icon.svg').resize(size, size).png().toFile(`static/icon-${size}.png`);
}
// iOS fills transparent corners with black and rounds the icon itself.
await sharp('assets/icon.svg').resize(180, 180).flatten({ background: '#ea580c' }).png().toFile('static/apple-touch-icon.png');
