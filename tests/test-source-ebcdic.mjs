// 回帰テスト: SOURCE_LINE_EBCDIC_OVERFLOW（固定桁RPG・DDS・CLで80バイト目をまたぐDBCS）と CL の扱い
import { Orchestrator } from '../build/orchestrator.js';

let failures = 0;
const RULE = 'SOURCE_LINE_EBCDIC_OVERFLOW';
const issuesOf = (code, file, considerDBCS = true) =>
  new Orchestrator({ language: 'ja', considerDBCS }).checkCode(code, 'standard', file).issues;
const eq = (actual, expected, msg) => {
  const ok = actual === expected;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}: ${msg}${ok ? '' : ` (期待 ${expected}, 実際 ${actual})`}`);
  if (!ok) failures++;
};
const check = (code, file, expected, msg, rule = RULE, dbcs = true) =>
  eq(issuesOf(code, file, dbcs).filter(i => i.rule === rule).length, expected, msg);
const k = n => '漢'.repeat(n); // SO/SI 込みで 2n+2 バイト

// --- DDS: 44 + 引用符2 + (2n+2) バイト ---
const dds = n => '     A'.padEnd(38) + '  5  2' + `'${k(n)}'`;
check(dds(16), 'X.dspf', 0, 'DDS 80バイトは非検出');
check(dds(17), 'X.dspf', 1, 'DDS 82バイトを検出');
check(dds(17), 'X.dspf', 0, 'DDS considerDBCS=false は非検出', RULE, false);

// --- 固定桁RPG: 35 + 'A=' 2 + 引用符2 + (2n+2) バイト ---
const cspec = n => '     C                   EVAL      ' + `A='${k(n)}'`;
check(cspec(20), 'X.rpgle', 0, 'C仕様書 DBCSが80バイト目で終わる行は非検出');
check(cspec(21), 'X.rpgle', 1, 'C仕様書 DBCSが82バイト目で終わる行を検出');
check('      /free\n' + `         a = '${k(35)}';`, 'X.rpgle', 1, '/free 内の行を検出');
check('     D FLD             S             10A   INZ'.padEnd(80) + '注釈', 'X.rpgle', 0,
  '文字数で桁81以降の注釈は対象外');
const parm = `     C                   PARM      '${k(3)}'INDATA           20`; // DBCS 3文字 = 文字数+5バイト
check(parm + ' '.repeat(75 - parm.length) + 'I', 'X.rpgle', 0, 'バイト位置81の注釈は対象外');
check('     C* ' + k(37), 'X.rpgle', 0, 'コメント行は COMMENT_LINE_EBCDIC_OVERFLOW に委ねる');
check('     C                   RETURN\n**CTDATA T\n' + k(42), 'X.rpgle', 0, 'コンパイル時データは対象外');

// --- CL: 13 + 11 + 'MSG(' 4 + 引用符2 + ')' 1 + (2n+2) バイト ---
const cl = n => `             PGM\n             SNDPGMMSG  MSG('${k(n)}')`;
check(cl(24), 'X.clle', 0, 'CL DBCSが79バイト目で終わる行は非検出');
check(cl(25), 'X.clle', 1, 'CL DBCSが81バイト目で終わる行を検出');
check(cl(25), undefined, 1, 'CL 拡張子がなくても PGM で判定');
check(`/* ${k(38)} */`, 'X.CLP', 1, 'CL コメント行も検出', 'COMMENT_LINE_EBCDIC_OVERFLOW');
check(cl(40), 'X.clle', 0, 'CL 100バイト超は二重に報告しない');
check(cl(40), 'X.clle', 1, 'CL 100バイト超は LINE_LENGTH', 'LINE_LENGTH');
check('PGM\n' + ' '.repeat(13) + 'A'.repeat(75), 'X.clle', 0, 'ASCIIのみの行は対象外');
// 桁6が 'D' になるCLの行を、RPGの仕様書として扱わない
eq(issuesOf('PGM\n     DCL        VAR(&LIBRARY) TYPE(*CHAR) LEN(10)\nENDPGM', 'X.clle').length, 0,
  'CLにRPGの規則を適用しない');

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
