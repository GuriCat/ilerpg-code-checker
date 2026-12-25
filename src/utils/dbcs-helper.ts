/**
 * ILE-RPG Coding Standards Checker - DBCS Helper
 * Utilities for handling Double-Byte Character Set (DBCS) strings
 */

/**
 * 変換先の CCSID。5035 は 5026/930/939 などの従来の日本語混用 CCSID を代表する
 */
export type TargetCcsid = 5035 | 1399;

/** Latin-1 のうち、5035 系で DBCS 側にある文字: ¦ § ¨ ° ± ´ ¶ × ÷ */
const LATIN1_DBCS_5035 = new Set([0xa6, 0xa7, 0xa8, 0xb0, 0xb1, 0xb4, 0xb6, 0xd7, 0xf7]);

/** CCSID によらず1バイトになる、ASCII 以外の記号: ¢ £ ¥ ¬ ‾ */
const SBCS_SIGNS = new Set([0xa2, 0xa3, 0xa5, 0xac, 0x203e]);

/**
 * DBCS Helper class
 * Provides utilities for calculating actual byte length considering DBCS shift characters
 */
export class DBCSHelper {
  /**
   * 1バイト（SBCS）に変換される文字か。
   * DBCS の範囲を列挙すると記号・罫線・ギリシャ文字などが漏れるため、
   * 数の少ない SBCS 側を列挙し、当たらない文字はすべて DBCS とみなす。
   */
  private static isSBCS(cp: number, ccsid: TargetCcsid): boolean {
    // ASCII と制御文字
    if (cp <= 0x9f) return true;
    // 半角カタカナ・半角句読点・半角ハングル、半角の記号
    if (cp >= 0xff61 && cp <= 0xffdc) return true;
    if (cp >= 0xffe8 && cp <= 0xffee) return true;
    if (SBCS_SIGNS.has(cp)) return true;
    // BOM は文字ではない。DBCS とみなすと BOM 付きソースの1行目が過大になる
    if (cp === 0xfeff) return true;
    if (ccsid === 1399) return cp === 0x20ac; // €
    return cp <= 0xff && !LATIN1_DBCS_5035.has(cp);
  }

  /**
   * Check if a character is a DBCS character
   * @param char Character to check (a surrogate pair counts as one character)
   * @param ccsid Target CCSID
   * @returns true if character is DBCS
   */
  static isDBCS(char: string, ccsid: TargetCcsid = 5035): boolean {
    const cp = char ? char.codePointAt(0) : undefined;
    return cp !== undefined && !this.isSBCS(cp, ccsid);
  }

  /**
   * Calculate the actual byte length of a string considering DBCS shift characters
   * In RPG, DBCS strings are enclosed with shift-out (SO) and shift-in (SI) characters,
   * each taking 1 byte. The format is: SO + DBCS_chars + SI
   *
   * @param str String to calculate
   * @param ccsid Target CCSID
   * @returns Actual byte length including shift characters
   */
  static calculateByteLength(str: string, ccsid: TargetCcsid = 5035): number {
    return this.analyzeString(str, ccsid).byteLength;
  }

  /**
   * Count DBCS characters in a string
   * @param str String to analyze
   * @param ccsid Target CCSID
   * @returns Number of DBCS characters
   */
  static countDBCSCharacters(str: string, ccsid: TargetCcsid = 5035): number {
    return this.analyzeString(str, ccsid).dbcsCount;
  }

  /**
   * Check if string contains any DBCS characters
   * @param str String to check
   * @param ccsid Target CCSID
   * @returns true if string contains DBCS characters
   */
  static containsDBCS(str: string, ccsid: TargetCcsid = 5035): boolean {
    return this.countDBCSCharacters(str, ccsid) > 0;
  }

  /**
   * Calculate the number of shift characters needed for a string
   * @param str String to analyze
   * @param ccsid Target CCSID
   * @returns Number of shift characters (SO and SI, 2 per DBCS run)
   */
  static calculateShiftCharacters(str: string, ccsid: TargetCcsid = 5035): number {
    return this.analyzeString(str, ccsid).shiftCharacters;
  }

  /**
   * DBCS の並びごとの EBCDIC バイト位置を求める
   * @param str 対象の行
   * @param ccsid 変換先の CCSID
   * @returns 並びごとの SO と SI のバイト位置（1始まり）
   */
  static findDBCSRuns(str: string, ccsid: TargetCcsid = 5035): Array<{ so: number; si: number }> {
    const runs: Array<{ so: number; si: number }> = [];
    let bytes = 0;
    let so = 0; // 0 = DBCS の並びの外

    for (const char of str) {
      const isCurrentDBCS = this.isDBCS(char, ccsid);
      if (isCurrentDBCS && so === 0) {
        so = ++bytes;
      } else if (!isCurrentDBCS && so !== 0) {
        runs.push({ so, si: ++bytes });
        so = 0;
      }
      bytes += isCurrentDBCS ? 2 : 1;
    }
    if (so !== 0) runs.push({ so, si: bytes + 1 });
    return runs;
  }

  /**
   * Get detailed byte analysis of a string
   * @param str String to analyze
   * @param ccsid Target CCSID
   * @returns Detailed analysis object (totalLength is in characters, not UTF-16 units)
   */
  static analyzeString(str: string, ccsid: TargetCcsid = 5035): {
    totalLength: number;
    byteLength: number;
    dbcsCount: number;
    sbcsCount: number;
    shiftCharacters: number;
    containsDBCS: boolean;
  } {
    let dbcsCount = 0;
    let sbcsCount = 0;
    let shiftCharacters = 0;
    let inDBCS = false;

    // for...of は文字（コードポイント）単位で回るため、サロゲートペアも1文字になる
    for (const char of str ?? '') {
      const isCurrentDBCS = this.isDBCS(char, ccsid);
      if (isCurrentDBCS) {
        dbcsCount++;
        if (!inDBCS) shiftCharacters += 2; // SO + 対になる SI
      } else {
        sbcsCount++;
      }
      inDBCS = isCurrentDBCS;
    }

    return {
      totalLength: dbcsCount + sbcsCount,
      byteLength: dbcsCount * 2 + sbcsCount + shiftCharacters,
      dbcsCount,
      sbcsCount,
      shiftCharacters,
      containsDBCS: dbcsCount > 0
    };
  }
}
