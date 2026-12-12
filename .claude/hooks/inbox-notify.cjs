// .claude/hooks/inbox-notify.cjs — 受け箱の未処理の文書を知らせる (読むだけ)
// 仕様 = ibm5250-mcp プロジェクトの docs/cross-project-inbox-design.md 6 節
const fs = require('fs'), path = require('path');
// CLAUDE_PROJECT_DIR が無いときは hook のファイルの場所 (.claude/hooks の 2 つ上) を基準にする
const dir = path.join(process.env.CLAUDE_PROJECT_DIR || path.resolve(__dirname, '..', '..'), 'docs', 'inbox');
try {
  const done = fs.existsSync(path.join(dir, 'PROCESSED.md')) ? fs.readFileSync(path.join(dir, 'PROCESSED.md'), 'utf8') : '';
  const pending = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'PROCESSED.md' && !done.includes(f));
  if (pending.length) console.log(`[受け箱] 未処理の引き継ぎ文書 ${pending.length} 件: ${pending.join(', ')} (docs/inbox/、扱ったら PROCESSED.md に記録)`);
} catch { /* 受け箱が無ければ何もしない */ }
