// 回帰テスト: DBCS の並びの位置（SO/SI）による文字化けの判定
// 期待値は IBM i V7R5 のコンパイルリストの実測に基づく。
//   SO≤80 かつ SI≥81          → 警告（全種類共通）
//   SO≥81 かつ SI≤100         → RPG は警告なし。DDS は SI≥92 で警告
//   行全体が100バイト超        → LINE_LENGTH に委ねる
//   SBCS だけ                  → 警告なし
import { Orchestrator } from '../build/orchestrator.js';
import { DBCSHelper } from '../build/utils/dbcs-helper.js';

let failures = 0, passed = 0;
const eq = (actual, expected, msg) => {
  if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; return; }
  failures++;
  console.log(`  FAIL: ${msg} (期待 ${JSON.stringify(expected)}, 実際 ${JSON.stringify(actual)})`);
};
const COMMENT = 'COMMENT_LINE_EBCDIC_OVERFLOW';
const SOURCE = 'SOURCE_LINE_EBCDIC_OVERFLOW';
const rulesOf = (code, file, lineNo) =>
  new Orchestrator({ language: 'ja', considerDBCS: true }).checkCode(code, 'standard', file).issues
    .filter(i => i.line === lineNo && [COMMENT, SOURCE].includes(i.rule)).map(i => i.rule);

// --- SO/SI の位置 ---
eq(DBCSHelper.findDBCSRuns('ABC'), [], 'DBCS なし');
eq(DBCSHelper.findDBCSRuns('漢字'), [{ so: 1, si: 6 }], '行全体が DBCS');
eq(DBCSHelper.findDBCSRuns('A漢B漢字C'), [{ so: 2, si: 5 }, { so: 7, si: 12 }], 'DBCS が2か所');

// --- 位置 × 個数 × 行の種類 ---
const kinds = [
  // [名前, ファイル, 前に置く行, 行の先頭, 規則, DDSか, 埋める文字]
  ['RPG *', 'X.rpgle', '', '     D* ', COMMENT, false, '.'],
  ['RPG //', 'X.rpgle', '', '       // ', COMMENT, false, '.'],
  ['RPG 行末の注釈', 'X.rpgle', '      /FREE\n', "       X = 'A'; // ", SOURCE, false, '.'],
  ['RPG 桁81以降の注釈', 'X.rpgle', '', '     D FLD             S              1A', SOURCE, false, ' '],
  ['DDS A*', 'X.dspf', '     A          R REC1\n', '     A* ', COMMENT, true, '.'],
  ['DDS フィールド行', 'X.dspf', '     A          R REC1\n', '     A            FLD1           1A  O  5  2', SOURCE, true, ' '],
  ['CL コメント', 'X.clle', 'PGM\n', '/* ', COMMENT, false, '.'],
  ['CL コマンド', 'X.clle', 'PGM\n', "  SNDPGMMSG MSG('", SOURCE, false, '.'],
];
for (const [name, file, pre, head, rule, isDDS, gap] of kinds) {
  for (const two of [false, true]) {
    for (let so = 70; so <= 98; so++) {
      for (const k of [1, 2, 5, 9]) {
        const start = two ? head + ' 漢字 ' : head;
        const fill = so - 1 - DBCSHelper.calculateByteLength(start);
        const si = so + 2 * k + 1;
        const code = pre + start + gap.repeat(fill) + '漢'.repeat(k);
        const expected = si <= 100 && ((so <= 80 && si >= 81) || (isDDS && si >= 92)) ? [rule] : [];
        eq(rulesOf(code, file, pre ? 2 : 1), expected, `${name} DBCS${two ? 2 : 1}か所 SO=${so} SI=${si}`);
      }
    }
  }
  // SBCS だけの行は、80バイトを超えても警告しない
  eq(rulesOf(pre + head.padEnd(95, 'x'), file, pre ? 2 : 1), [], `${name} SBCSのみ95バイト`);
}

console.log(`  PASS: ${passed}件`);
console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
