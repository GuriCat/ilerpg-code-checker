// 回帰テスト: DBCSHelper の EBCDIC バイト長計算（SO/SI 込み）
// 記号・罫線・ギリシャ文字・サロゲートペアが SBCS 扱いになる不具合（v0.0.18 で修正）。
import { DBCSHelper } from '../build/utils/dbcs-helper.js';
import { Orchestrator } from '../build/orchestrator.js';

let failures = 0;
const eq = (actual, expected, msg) => {
  const ok = actual === expected;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}${ok ? '' : ` (期待 ${expected}, 実際 ${actual})`}`);
  if (!ok) failures++;
};

// --- バイト長 ---
const cases = [
  ['→', 4], ['※注意', 8], ['■処理', 8], ['A→B', 6], ['在庫→出庫', 12],
  ['───', 8], ['// ■ 在庫更新 → 出庫', 30],
  ['ΑЯ', 6], ['×÷', 6], ['𠮷野家', 8],
  // 変わらないこと
  ['', 0], ['ABC 123', 7], ['ｱｲｳ', 3], ['在庫 1件', 12], ['¥¬', 2],
  ['\uFEFFABC', 4], // BOM は DBCS とみなさない
  ['①確認', 8, 1399], ['€', 1, 1399],
];
for (const [text, expected, ccsid] of cases) {
  eq(DBCSHelper.calculateByteLength(text, ccsid), expected, `${JSON.stringify(text)} = ${expected}バイト`);
}

const a = DBCSHelper.analyzeString('A𠮷→B');
eq(a.totalLength, 4, 'analyzeString: totalLength は文字数');
eq(a.dbcsCount, 2, 'analyzeString: dbcsCount');
eq(a.sbcsCount, 2, 'analyzeString: sbcsCount');
eq(a.shiftCharacters, 2, 'analyzeString: shiftCharacters');

// --- 検査単位 ---
const count = (code, rule, file) =>
  new Orchestrator({ language: 'ja', considerDBCS: true })
    .checkCode(code, 'standard', file).issues.filter(i => i.rule === rule).length;

eq(count('       // ' + '─'.repeat(36), 'COMMENT_LINE_EBCDIC_OVERFLOW'), 1, '罫線の注記行(84バイト)を検出');
eq(count('       // ' + '─'.repeat(34), 'COMMENT_LINE_EBCDIC_OVERFLOW'), 0, '罫線の注記行(80バイト)は非検出');
eq(count('       // ' + '─'.repeat(50), 'LINE_LENGTH'), 1, '罫線の注記行(112バイト)は LINE_LENGTH');
const dSpec = '     D WKFLD           S             10A'.padEnd(80);
eq(count(dSpec + '→'.repeat(10), 'COMMENT_DBCS_OVERFLOW'), 1, '記号だけの注釈領域(22バイト)を検出');
eq(count(dSpec + '→'.repeat(9), 'COMMENT_DBCS_OVERFLOW'), 0, '記号だけの注釈領域(20バイト)は非検出');

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
