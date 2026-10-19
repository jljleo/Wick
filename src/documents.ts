import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { exec, hash } from './repository.ts';
import { UserError } from './domain.ts';

export async function extractDocument(name: string, content: Buffer, directory: string) {
  if (!content.length || content.length > 8 * 1024 * 1024) throw new UserError('文档需小于 8 MB，且不能为空。');
  const extension = extname(name).toLowerCase();
  const id = randomUUID();
  let text: string;
  if (['.txt', '.md', '.markdown'].includes(extension)) text = content.toString('utf8');
  else if (extension === '.pdf' || extension === '.docx') {
    await mkdir(directory, { recursive: true });
    const file = join(directory, `${id}${extension}`);
    const output = join(directory, `${id}.txt`);
    try {
      await writeFile(file, content, { mode: 0o600 });
      if (extension === '.pdf') {
        await exec('pdftotext', ['-layout', file, output], { timeout: 15000, maxBuffer: 1024 * 1024 });
        text = await readFile(output, 'utf8');
      } else if (process.platform === 'darwin') {
        text = (await exec('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], { timeout: 15000, maxBuffer: 1024 * 1024 })).stdout;
      } else {
        throw new UserError('当前系统的 DOCX 提取器未配置，请先转换为 Markdown 或 TXT。');
      }
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError(extension === '.pdf' ? 'PDF 提取失败。请安装 pdftotext，或上传可提取文字的 PDF。扫描件暂不支持。' : 'Word 提取失败，请转换为 Markdown 或 TXT。');
    } finally { await rm(file, { force: true }); await rm(output, { force: true }); }
  } else throw new UserError('支持 Markdown、TXT、DOCX 和可提取文字的 PDF。');
  text = text.replace(/\u0000/g, '').trim();
  if (!text) throw new UserError('没有提取到文字，扫描件暂不支持。');
  if (text.length > 100000) throw new UserError('文档文字超过 10 万字，请拆分后导入。');
  return { id, name: name.slice(0, 200), text, hash: hash(content), createdAt: new Date().toISOString() };
}
