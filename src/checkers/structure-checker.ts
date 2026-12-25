/**
 * ILE-RPG Coding Standards Checker - Structure Checker
 * Checks structural issues such as specification order, column positions, and line length
 */

import { ParsedLine, Issue, CheckLevel, Checker } from '../types/index.js';
import { LineAnalyzer } from '../parser/line-analyzer.js';
import { DBCSHelper } from '../utils/dbcs-helper.js';

/**
 * Structure Checker class
 * Detects structural issues in RPG code
 */
export class StructureChecker implements Checker {
  name = 'StructureChecker';
  private analyzer: LineAnalyzer;
  private considerDBCS: boolean;

  constructor(considerDBCS: boolean = false) {
    this.analyzer = new LineAnalyzer();
    this.considerDBCS = considerDBCS;
  }

  /**
   * 構造チェックを実行
   * @param lines パース済み行の配列
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  check(lines: ParsedLine[], checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // 仕様書順序のチェック
    issues.push(...this.checkSpecificationOrder(lines));

    // 桁位置のチェック
    issues.push(...this.checkColumnPositions(lines, checkLevel));

    // 行の長さのチェック
    issues.push(...this.checkLineLength(lines));

    // 注釈領域のDBCSバイト長チェック（considerDBCS有効時のみ）
    if (this.considerDBCS) {
      issues.push(...this.checkCommentArea(lines));
      issues.push(...this.checkCommentLineLength(lines));
      issues.push(...this.checkCodeLineLength(lines));
    }

    return issues;
  }

  /**
   * CLソースのチェック。CLには仕様書も桁の区切りもないため、行の長さだけを見る。
   * @param lines パース済み行の配列
   * @returns 検出された問題の配列
   */
  checkCL(lines: ParsedLine[]): Issue[] {
    const issues = this.checkLineLength(lines);
    if (this.considerDBCS) {
      for (const line of lines) {
        const issue = this.checkSourceLineBytes(line, line.rawContent.trimEnd());
        if (issue) issues.push(issue);
      }
    }
    return issues;
  }

  /**
   * 仕様書の順序をチェック
   * H→F→D→P→I→C→O の順序で記述されているかを確認
   *
   * 重要な例外: RPG IVではP仕様書のB-Eブロック内にD仕様書でローカル変数・
   * プロシージャI/F・プロトタイプを定義できる。これは正常なパターンであり、
   * SPEC_ORDERエラーとして報告しない。
   *
   * @param lines パース済み行の配列
   * @returns 検出された問題の配列
   */
  private checkSpecificationOrder(lines: ParsedLine[]): Issue[] {
    const issues: Issue[] = [];
    // RPG IVのソース構成:
    //   メインセクション: H → F → D → I → C → O
    //   サブプロシージャセクション: P → D → C → P (繰り返し可)
    // P仕様書はO仕様書の後に出現可能（サブプロシージャセクション開始）
    const mainOrder = ['H', 'F', 'D', 'I', 'C', 'O'];
    let lastMainSpecIndex = -1;
    let inProcedureSection = false; // サブプロシージャセクションに入ったか
    let inProcedure = false; // P...B/P...Eブロック内かどうか

    for (const line of lines) {
      // コメント行、UNKNOWN、FREE形式はスキップ
      if (line.isComment || line.specificationType === 'UNKNOWN' ||
          line.specificationType === 'FREE' || line.specificationType === 'COMMENT') {
        continue;
      }

      // P仕様書のB/E追跡（名前継続行は除外）
      if (line.specificationType === 'P' && line.rawContent.length >= 24) {
        const pCodeArea = line.rawContent.substring(0, Math.min(80, line.rawContent.length)).trimEnd();
        if (!pCodeArea.endsWith('...')) {
          const beginEnd = line.rawContent[23].toUpperCase();
          if (beginEnd === 'B') {
            inProcedure = true;
            inProcedureSection = true;
          } else if (beginEnd === 'E') {
            inProcedure = false;
          }
        }
        // P仕様書はサブプロシージャセクション開始を示す
        if (!inProcedureSection) {
          inProcedureSection = true;
        }
        continue; // P仕様書自体は順序チェック対象外
      }

      // サブプロシージャセクション内のD/C仕様書は順序チェック対象外
      // （ローカル変数定義やプロシージャI/F、ローカル計算は正常）
      if (inProcedureSection && (line.specificationType === 'D' || line.specificationType === 'C')) {
        continue;
      }

      // サブプロシージャセクション内のO仕様書は順序チェック対象外
      // （O仕様書は通常メインセクションだが、P-E後のO仕様書は特殊ケース）
      if (inProcedureSection) {
        continue;
      }

      const currentSpecIndex = mainOrder.indexOf(line.specificationType);
      if (currentSpecIndex === -1) continue;

      // 順序が逆転している場合
      if (currentSpecIndex < lastMainSpecIndex) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 6,
          message: `仕様書の順序が不正です。${line.specificationType}仕様書は${mainOrder[lastMainSpecIndex]}仕様書の後に配置できません。`,
          rule: 'SPEC_ORDER',
          ruleDescription: 'メインセクションの仕様書は H→F→D→I→C→O の順序で記述する必要があります。サブプロシージャ（P仕様書）はメインセクションの後に配置します。',
          suggestion: `${line.specificationType}仕様書を適切な位置に移動してください。`,
          codeSnippet: line.rawContent
        });
      }

      lastMainSpecIndex = currentSpecIndex;
    }

    return issues;
  }

  /**
   * 桁位置をチェック
   * @param lines パース済み行の配列
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkColumnPositions(lines: ParsedLine[], checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // PR/PIブロックの追跡:
    // D仕様書で宣言型(col24-25)がPR/PIの行以降、宣言型が空白のD行は
    // パラメータ定義であり、col22-23は値にかかわらず空白必須（RNF3780）。
    // 宣言型が非空白の別定義（DS/S/C/E）または他仕様書の行でブロック終了。
    let inPrPiBlock = false;

    for (const line of lines) {
      if (line.isComment) continue;

      let isPrPiParameter = false;
      if (line.specificationType === 'D') {
        if (!line.isContinuation) {
          const raw = line.rawContent;
          const codeArea = raw.substring(0, Math.min(80, raw.length)).trimEnd();
          // 名前継続行（...）は宣言型を持たないため状態を変えない
          if (!codeArea.endsWith('...')) {
            const declType = raw.length >= 24 ? raw.substring(23, 25).trim().toUpperCase() : '';
            if (declType === 'PR' || declType === 'PI') {
              inPrPiBlock = true;
            } else if (declType !== '') {
              inPrPiBlock = false;
            } else {
              isPrPiParameter = inPrPiBlock;
            }
          }
        }
      } else if (line.specificationType !== 'UNKNOWN' && line.specificationType !== 'COMMENT') {
        // 他仕様書（F/C/P等）やFREE行が来たらPR/PIブロック終了
        inPrPiBlock = false;
      }

      const columnIssues = this.checkLineColumnPositions(line, checkLevel, isPrPiParameter);
      issues.push(...columnIssues);
    }

    return issues;
  }

  /**
   * 1行の桁位置をチェック
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkLineColumnPositions(line: ParsedLine, checkLevel: CheckLevel, isPrPiParameter: boolean = false): Issue[] {
    switch (line.specificationType) {
      case 'H':
        return this.checkHSpecColumns(line, checkLevel);
      case 'F':
        return this.checkFSpecColumns(line, checkLevel);
      case 'D':
        return this.checkDSpecColumns(line, checkLevel, isPrPiParameter);
      case 'P':
        return this.checkPSpecColumns(line, checkLevel);
      case 'C':
        return this.checkCSpecColumns(line, checkLevel);
      default:
        return [];
    }
  }

  /**
   * H仕様書の桁位置チェック
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkHSpecColumns(line: ParsedLine, checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // 6桁目が'H'であることを確認
    if (line.rawContent.length >= 6 && line.rawContent[5].toUpperCase() !== 'H') {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 6,
        message: 'H仕様書の6桁目は\'H\'である必要があります。',
        rule: 'H_SPEC_COL6',
        codeSnippet: line.rawContent
      });
    }

    // 7-80桁目にキーワードが記述されているか（strictレベルのみ）
    if (checkLevel === 'strict' && line.rawContent.length > 6) {
      const keyword = line.rawContent.substring(6).trim();
      if (keyword.length === 0) {
        issues.push({
          severity: 'warning',
          category: 'structure',
          line: line.lineNumber,
          column: 7,
          message: 'H仕様書にキーワードが記述されていません。',
          rule: 'H_SPEC_KEYWORD',
          suggestion: 'DFTACTGRP、ACTGRP、BNDDIRなどのキーワードを記述してください。'
        });
      }
    }

    return issues;
  }

  /**
   * F仕様書の桁位置チェック
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkFSpecColumns(line: ParsedLine, checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // 6桁目が'F'であることを確認
    if (line.rawContent.length >= 6 && line.rawContent[5].toUpperCase() !== 'F') {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 6,
        message: 'F仕様書の6桁目は\'F\'である必要があります。',
        rule: 'F_SPEC_COL6',
        codeSnippet: line.rawContent
      });
    }

    // Skip further checks for continuation lines (blank filename field is normal for continuation)
    if (line.isContinuation) {
      return issues;
    }

    // Check filename field (columns 7-16)
    if (line.rawContent.length >= 16 && checkLevel !== 'basic') {
      const fileName = line.rawContent.substring(6, 16).trim();
      if (fileName.length === 0) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 7,
          endColumn: 16,
          message: 'F仕様書のファイル名（7-16桁）が空です。',
          rule: 'F_SPEC_FILENAME',
          ruleDescription: 'F仕様書の7-16桁にはファイル名を記述する必要があります。継続行の場合はファイル名フィールドを空白にします。',
          suggestion: 'ファイル名を記述してください。',
          codeSnippet: line.rawContent
        });
      }
    }

    // Check file type (column 17) for standard level and above
    if (line.rawContent.length >= 17 && checkLevel !== 'basic') {
      const fileType = line.rawContent[16].toUpperCase();
      const validTypes = ['I', 'O', 'U', 'C', ' '];
      if (!validTypes.includes(fileType)) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 17,
          message: `F仕様書のファイルタイプ（17桁）が不正です: '${fileType}'`,
          rule: 'F_SPEC_FILE_TYPE',
          ruleDescription: '有効なファイルタイプ: I（入力）, O（出力）, U（更新）, C（組合せ）, または空白',
          codeSnippet: line.rawContent
        });
      }
    }

    // デバイス（36-42桁）のチェック（standardレベル以上）
    if (line.rawContent.length >= 42 && checkLevel !== 'basic') {
      const device = line.rawContent.substring(35, 42).trim();
      if (device.length > 0) {
        const validDevices = ['DISK', 'PRINTER', 'WORKSTN', 'SPECIAL'];
        const deviceUpper = device.toUpperCase();
        if (!validDevices.some(valid => deviceUpper.startsWith(valid))) {
          issues.push({
            severity: 'warning',
            category: 'structure',
            line: line.lineNumber,
            column: 36,
            endColumn: 42,
            message: `F仕様書のデバイス（36-42桁）が一般的でない値です: '${device}'`,
            rule: 'F_SPEC_DEVICE',
            ruleDescription: '一般的なデバイス: DISK, PRINTER, WORKSTN, SPECIAL',
            suggestion: 'デバイス名が正しいか確認してください。',
            codeSnippet: line.rawContent
          });
        }
      }
    }

    return issues;
  }

  /**
   * D仕様書の桁位置チェック
   *
   * RPG IV固定形式D仕様書の桁位置ルール:
   *   桁6:     仕様書種別 'D'
   *   桁7-21:  名前フィールド (15桁)
   *   桁22:    外部記述 (E/空白)
   *   桁23:    データ構造タイプ
   *   桁24-25: 宣言型 (PR/PI/DS/S/C/空白)
   *   桁26-32: From/To位置 (7桁)
   *   桁33-39: 内部長 (7桁、右詰め)
   *   桁40:    データ型 (A/B/C/D/F/G/I/N/O/P/S/T/U/Z/*)
   *   桁41-42: 小数桁 (右詰め)
   *   桁43-80: キーワード
   *
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkDSpecColumns(line: ParsedLine, checkLevel: CheckLevel, isPrPiParameter: boolean = false): Issue[] {
    const issues: Issue[] = [];

    // 6桁目が'D'であることを確認
    if (line.rawContent.length >= 6 && line.rawContent[5].toUpperCase() !== 'D') {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 6,
        message: 'D仕様書の6桁目は\'D\'である必要があります。',
        rule: 'D_SPEC_COL6',
        codeSnippet: line.rawContent
      });
    }

    // コメント行・継続行はこれ以上のチェックをスキップ
    if (line.isComment || line.isContinuation) {
      return issues;
    }

    // 名前継続行（...で終わる行）は桁位置チェックをスキップ
    // RPGでは15文字を超える名前を `D longName...` と書き、
    // `...`が通常の桁位置フィールド（col22-25等）に重なることがある。
    // この行は名前フィールドの拡張であり、通常の桁位置ルールは適用されない。
    // col81-100はコメント領域のため、col1-80のみで判定する。
    const codeArea = line.rawContent.substring(0, Math.min(80, line.rawContent.length)).trimEnd();
    if (codeArea.endsWith('...')) {
      // 名前継続行固有のチェックのみ実行
      issues.push(...this.checkDSpecNameContinuation(line));
      return issues;
    }

    // 名前（7-21桁）のチェック（standardレベル以上）
    if (line.rawContent.length >= 21 && checkLevel !== 'basic') {
      const name = line.rawContent.substring(6, 21).trim();
      // 桁22以降にデータがある場合のみ警告（宣言型やキーワードのみの行は除外）
      const hasFieldData = line.rawContent.length > 21 && line.rawContent.substring(21).trim().length > 0;
      if (name.length === 0 && hasFieldData) {
        // 宣言型のみの行（TEMPLATE等）は名前なしでも正常
        const declType = line.rawContent.length >= 25 ? line.rawContent.substring(23, 25).trim() : '';
        const kw = line.rawContent.length > 42 ? line.rawContent.substring(42).trim() : '';
        const isTemplateOrKwOnly = declType.length > 0 || /^(TEMPLATE|LIKEDS|LIKE|EXTPROC|EXTPGM)/.test(kw);
        if (!isTemplateOrKwOnly) {
          issues.push({
            severity: 'warning',
            category: 'structure',
            line: line.lineNumber,
            column: 7,
            endColumn: 21,
            message: 'D仕様書の名前フィールド（7-21桁）が空です。',
            rule: 'D_SPEC_NAME',
            suggestion: '変数名またはデータ構造名を記述してください。',
            codeSnippet: line.rawContent
          });
        }
      }
    }

    // 名前継続（...）のチェック（basicレベルでも実行）
    issues.push(...this.checkDSpecNameContinuation(line));

    // --- standardレベル以上のチェック ---
    if (checkLevel === 'basic') {
      return issues;
    }

    // 宣言型フィールド（桁24-25）のチェック
    issues.push(...this.checkDSpecDeclarationType(line));

    // 宣言型の桁位置誤配置チェック（col22-23にDS/PR/PI等がないか）
    issues.push(...this.checkDSpecDeclTypeMisplaced(line));

    // col22（外部記述）・col23（DS型）の値検証と名前あふれ検出
    issues.push(...this.checkDSpecBlankFields(line, isPrPiParameter));

    // サブフィールド名末尾ピリオドチェック
    issues.push(...this.checkDSpecTrailingPeriod(line));

    // データ型（桁40）のチェック
    issues.push(...this.checkDSpecDataType(line));

    // サイズフィールド（桁33-39）のチェック
    issues.push(...this.checkDSpecSizeField(line));

    // 小数桁フィールド（桁41-42）のチェック
    issues.push(...this.checkDSpecDecimalField(line));

    // 桁ずれ検出（ヒューリスティック）
    issues.push(...this.checkDSpecColumnShift(line));

    // --- strictレベルのチェック ---
    if (checkLevel === 'strict') {
      // 名前フィールドの配置検証
      issues.push(...this.checkDSpecNamePosition(line));
    }

    return issues;
  }

  /**
   * D仕様書の宣言型フィールド（桁24-25）をチェック
   * 有効値: PR, PI, DS, S, C, E, 空白
   */
  private checkDSpecDeclarationType(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 25) return issues;

    const declField = line.rawContent.substring(23, 25);
    const declTrimmed = declField.trim();

    if (declTrimmed.length === 0) return issues; // 空白は正常

    const validDeclTypes = ['PR', 'PI', 'DS', 'S', 'C', 'E'];
    // 1文字の場合は右側が空白 (例: "S ", "C ", "E ")
    const normalizedDecl = declTrimmed.toUpperCase();

    if (!validDeclTypes.includes(normalizedDecl)) {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 24,
        endColumn: 25,
        message: `D仕様書の宣言型（24-25桁）が不正です: '${declField}'`,
        rule: 'D_SPEC_DECL_TYPE',
        ruleDescription: '有効な宣言型: PR（プロトタイプ）, PI（プロシージャI/F）, DS（データ構造）, S（スタンドアロン）, C（定数）, E（列挙型）, または空白',
        suggestion: '24-25桁目の宣言型を確認してください。桁ずれの可能性があります。',
        codeSnippet: line.rawContent
      });
    }

    return issues;
  }

  /**
   * D仕様書のデータ型（桁40）をチェック
   * 有効値: A, B, C, D, F, G, I, N, O, P, S, T, U, Z, *, 空白
   */
  private checkDSpecDataType(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 40) return issues;

    const dataType = line.rawContent[39];
    const validTypes = ['A', 'B', 'C', 'D', 'F', 'G', 'I', 'N', 'O', 'P', 'S', 'T', 'U', 'Z', '*', ' '];

    if (!validTypes.includes(dataType.toUpperCase())) {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 40,
        message: `D仕様書のデータ型（40桁）が不正です: '${dataType}'`,
        rule: 'D_SPEC_DATATYPE',
        ruleDescription: '有効なデータ型: A, B, C, D, F, G, I, N, O, P, S, T, U, Z, *, または空白',
        suggestion: '40桁目のデータ型を確認してください。桁ずれの可能性があります。',
        codeSnippet: line.rawContent
      });
    }

    return issues;
  }

  /**
   * D仕様書のサイズフィールド（桁33-39）をチェック
   * - 数値のみ（存在する場合）で右詰め
   * - 非数値文字がサイズ位置にある場合は桁ずれの可能性
   * - ポインタ型(*)の場合は桁40に配置されるべき
   */
  private checkDSpecSizeField(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 39) return issues;

    const sizeField = line.rawContent.substring(32, 39); // 桁33-39 (0-indexed: 32-38)
    const sizeTrimmed = sizeField.trim();

    if (sizeTrimmed.length === 0) return issues; // 空白は正常（LIKEDS等）

    // 数値のみであるべき（右詰め）
    if (!/^\d+$/.test(sizeTrimmed)) {
      // ポインタ型の場合: 桁39(idx38)に'*'があるのは正常（桁40=idx39へ配置すべきだが、
      // 実際にはサイズフィールドの最後の桁にポインタ型が入ることがある）
      // ただし '*' 単独で桁39にある場合はデータ型として桁40に配置すべき
      if (sizeTrimmed === '*') {
        // 桁39に'*'があるが、これは桁40(データ型)に配置されるべき
        // ただしRPGでは桁40に*が来るので、この位置にあるのは桁ずれ
        // ※extractColumnがtrimするため、ここでは生データで確認
        const rawChar39 = line.rawContent[38]; // 桁39 (0-indexed: 38)
        if (rawChar39 === '*') {
          // 桁39に*がある（桁40ではない）= 桁ずれ
          // 修正コード生成: 桁39の*を消してcol40に移動
          const raw = line.rawContent;
          const padded = raw.padEnd(40);
          const corrected = padded.substring(0, 38) + ' *' + padded.substring(40);
          issues.push({
            severity: 'error',
            category: 'structure',
            line: line.lineNumber,
            column: 33,
            endColumn: 39,
            message: 'D仕様書のサイズフィールド（33-39桁）にポインタ型\'*\'があります。ポインタ型は40桁に配置してください。',
            rule: 'D_SPEC_POINTER_POSITION',
            ruleDescription: 'ポインタ型(*)はデータ型フィールド（40桁）に配置する必要があります。サイズフィールド（33-39桁）には数値のみ記述できます。',
            suggestion: '桁位置がずれている可能性があります。ポインタ型\'*\'を40桁に配置してください。',
            codeSnippet: line.rawContent,
            correctedCode: corrected
          });
        }
      } else {
        // キーワードやデータ型文字がサイズ位置に入っている = 桁ずれの可能性大
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 33,
          endColumn: 39,
          message: `D仕様書のサイズフィールド（33-39桁）に非数値が含まれています: '${sizeTrimmed}'`,
          rule: 'D_SPEC_SIZE_FIELD',
          ruleDescription: 'サイズフィールド（33-39桁）には数値（内部長）のみ記述できます。非数値文字がある場合、桁位置がずれている可能性があります。',
          suggestion: '桁位置を確認してください。サイズは33-39桁に右詰めで記述します。',
          codeSnippet: line.rawContent
        });
      }
    }

    return issues;
  }

  /**
   * D仕様書の小数桁フィールド（桁41-42）をチェック
   * - 数値のみ（存在する場合）で右詰め
   * - 有効範囲: 0-63
   */
  private checkDSpecDecimalField(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 42) return issues;

    const decField = line.rawContent.substring(40, 42); // 桁41-42 (0-indexed: 40-41)
    const decTrimmed = decField.trim();

    if (decTrimmed.length === 0) return issues; // 空白は正常

    // 数値のみであるべき
    if (!/^\d+$/.test(decTrimmed)) {
      issues.push({
        severity: 'warning',
        category: 'structure',
        line: line.lineNumber,
        column: 41,
        endColumn: 42,
        message: `D仕様書の小数桁（41-42桁）に非数値が含まれています: '${decTrimmed}'`,
        rule: 'D_SPEC_DECIMAL',
        ruleDescription: '小数桁フィールド（41-42桁）には数値のみ記述できます。桁位置がずれている可能性があります。',
        suggestion: '桁位置を確認してください。小数桁は41-42桁に右詰めで記述します。',
        codeSnippet: line.rawContent
      });
    } else {
      // 範囲チェック (0-63)
      const decValue = parseInt(decTrimmed, 10);
      if (decValue < 0 || decValue > 63) {
        issues.push({
          severity: 'warning',
          category: 'structure',
          line: line.lineNumber,
          column: 41,
          endColumn: 42,
          message: `D仕様書の小数桁（41-42桁）が有効範囲外です: ${decValue}`,
          rule: 'D_SPEC_DECIMAL',
          ruleDescription: '小数桁フィールドの有効範囲は0-63です。',
          suggestion: '小数桁の値を確認してください。',
          codeSnippet: line.rawContent
        });
      }
    }

    return issues;
  }

  /**
   * D仕様書の桁ずれを検出するヒューリスティックチェック
   *
   * DSPEC_COLUMN_FIX.mdで報告された典型的な桁ずれパターン:
   * - キーワード（LIKEDS, CONST, VARYING等）がサイズフィールド(33-39)に侵入
   * - データ型+サイズ（例: "10I"）が本来の桁位置から1桁以上ずれ
   * - 名前フィールドの余分なスペースにより全体が右にシフト
   */
  private checkDSpecColumnShift(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 43) return issues;

    // サイズフィールド（桁33-39）にキーワードが含まれていないか
    const sizeField = line.rawContent.substring(32, 39);
    const knownKeywords = [
      'LIKEDS', 'LIKE', 'CONST', 'VARYING', 'VALUE', 'INZ',
      'DIM', 'EXTPROC', 'EXTPGM', 'OVERLAY', 'BASED', 'TEMPLATE',
      'QUALIFIED', 'NOOPT', 'STATIC', 'DTAARA', 'PREFIX', 'EXPORT',
      'IMPORT', 'ALIGN', 'OPTIONS', 'ASCEND', 'DESCEND', 'CTDATA'
    ];

    for (const kw of knownKeywords) {
      if (sizeField.toUpperCase().includes(kw.substring(0, Math.min(kw.length, 7)))) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 33,
          endColumn: 42,
          message: `D仕様書の桁位置がずれています。サイズフィールド（33-39桁）にキーワード'${kw}'の一部が検出されました。`,
          rule: 'D_SPEC_COLUMN_SHIFT',
          ruleDescription: 'キーワードは43桁以降に記述する必要があります。サイズフィールド（33-39桁）にキーワードが含まれている場合、名前フィールドの桁位置がずれている可能性があります。',
          suggestion: '名前フィールド（7-21桁、15桁固定）の長さを確認し、桁位置を修正してください。宣言名は桁7開始、サブフィールドは桁8開始です。',
          codeSnippet: line.rawContent
        });
        break; // 1つ検出したら十分
      }
    }

    return issues;
  }

  /**
   * D仕様書の名前フィールド配置検証（strictレベル）
   *
   * DSPEC_COLUMN_FIX.mdに基づく配置規則:
   * - 宣言名（DS名, PR名, 定数名等）: 桁7開始（'D'の直後）
   * - サブフィールド: 桁8開始（'D'の後に1つスペース）
   * - 無名行（継続行, TEMPLATE等）: 桁7-21は全て空白
   */
  private checkDSpecNamePosition(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 25) return issues;

    const nameField = line.rawContent.substring(6, 21); // 桁7-21 (15桁)
    const nameTrimmed = nameField.trim();
    if (nameTrimmed.length === 0) return issues; // 無名行はスキップ

    // 宣言型を取得（桁24-25）
    const declType = line.rawContent.length >= 25 ? line.rawContent.substring(23, 25).trim().toUpperCase() : '';
    const hasDeclType = ['PR', 'PI', 'DS', 'S', 'C', 'E'].includes(declType);

    if (hasDeclType) {
      // 宣言名は桁7開始: nameField[0]（桁7）が非空白であるべき
      if (nameField[0] === ' ') {
        // 修正コード生成: 名前を桁7開始に左詰め
        const correctedName = nameTrimmed.padEnd(15);
        const corrected = line.rawContent.substring(0, 6) + correctedName + line.rawContent.substring(21);
        issues.push({
          severity: 'info',
          category: 'structure',
          line: line.lineNumber,
          column: 7,
          endColumn: 21,
          message: `D仕様書の宣言名'${nameTrimmed}'は桁7から開始することが推奨されます（現在、先頭にスペースがあります）。`,
          rule: 'D_SPEC_NAME_POSITION',
          ruleDescription: 'DS/PR/PI/S/C等の宣言名は桁7（D仕様書識別子の直後）から開始するスタイルが推奨されます。桁7-21の範囲内であればコンパイルは可能です。',
          suggestion: `'${nameTrimmed}'の前の余分なスペースを削除してください。`,
          codeSnippet: line.rawContent,
          correctedCode: corrected
        });
      }
    } else {
      // サブフィールドは桁8開始: nameField[0]（桁7）が空白、nameField[1]（桁8）が非空白
      if (nameTrimmed.length > 0 && nameField[0] !== ' ') {
        // 修正コード生成: 桁7にスペースを入れて桁8から名前開始
        const correctedName = ' ' + nameTrimmed.padEnd(14);
        const corrected = line.rawContent.substring(0, 6) + correctedName + line.rawContent.substring(21);
        issues.push({
          severity: 'info',
          category: 'structure',
          line: line.lineNumber,
          column: 7,
          endColumn: 21,
          message: `D仕様書のサブフィールド'${nameTrimmed}'は桁8から開始することが推奨されます（桁7にスペースを推奨）。`,
          rule: 'D_SPEC_NAME_POSITION',
          ruleDescription: 'サブフィールド（宣言型なし）は桁8から開始するスタイルが推奨されます（桁7は空白）。宣言名（DS/PR/PI等）と区別するためです。桁7-21の範囲内であればコンパイルは可能です。',
          suggestion: `'${nameTrimmed}'の前にスペースを1つ追加してください。`,
          codeSnippet: line.rawContent,
          correctedCode: corrected
        });
      }
    }

    return issues;
  }

  /**
   * D仕様書の名前継続（...）構文チェック
   *
   * DSPEC_COLUMN_FIX.md 7.2:
   * - `...` の前にフル名を書く（切り詰めない）
   * - `...` は名前フィールド（col21）を越えてよい（col77まで可）
   * - 次行の名前フィールド（col7-21）は空白にし、定義型・キーワード等を書く
   *
   * 間違い例: 名前を14文字で切り詰め、次行に残り文字+宣言型を書くパターン
   *   D pdfWriteTraile...
   *   D r               PR       ...
   * 正しい例:
   *   D pdfWriteTrailer...
   *   D                 PR       ...
   */
  private checkDSpecNameContinuation(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];

    // `...` で終わるD仕様書行を検出
    const trimmed = line.rawContent.trimEnd();
    if (!trimmed.endsWith('...')) return issues;

    // 名前フィールド部分（桁7以降で`...`前まで）を取得
    if (line.rawContent.length < 10) return issues;
    const afterD = line.rawContent.substring(6); // 桁7以降
    const dotsIndex = afterD.indexOf('...');
    if (dotsIndex < 0) return issues;

    const nameBeforeDots = afterD.substring(0, dotsIndex).trimStart();

    // 名前の最後の文字が桁21(idx20)以前に収まっていて`...`がある場合、
    // 名前を切り詰めている可能性がある。ただしこれ自体は問題ない場合も多い。
    // 問題なのは次の行のパターンと合わせて判断する。
    // ここでは名前継続行であることをマークし、ピリオド付き名前のチェックを行う

    return issues;
  }

  /**
   * D仕様書のサブフィールド名末尾ピリオドチェック
   *
   * DSPEC_COLUMN_FIX.md 7.4:
   * DSサブフィールド名の末尾にピリオド`.`があると、コンパイラは
   * 修飾名(qualified name)として解釈する（RNF0622, RNF0623）。
   *
   * 間違い例:
   *   D entrySelector.
   *   D                               10I 0
   * 修正: ピリオドを除去し1行に統合
   */
  private checkDSpecTrailingPeriod(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 7) return issues;

    // 名前フィールド（桁7-21）を取得
    const nameEnd = Math.min(21, line.rawContent.length);
    const nameField = line.rawContent.substring(6, nameEnd).trimEnd();

    // 名前の末尾にピリオドがあるかチェック（`...`継続は除外）
    if (nameField.endsWith('.') && !nameField.endsWith('...')) {
      const actualName = nameField.trim();
      // 修正コード生成: ピリオドを除去
      const corrected = line.rawContent.substring(0, 6) +
        nameField.replace(/\.$/, '') +
        line.rawContent.substring(nameEnd);
      issues.push({
        severity: 'error',
        category: 'syntax',
        line: line.lineNumber,
        column: 7,
        endColumn: 21,
        message: `D仕様書のサブフィールド名'${actualName}'の末尾にピリオドがあります。コンパイラは修飾名として解釈します（RNF0622/RNF0623）。`,
        rule: 'D_SPEC_TRAILING_PERIOD',
        ruleDescription: 'サブフィールド名の末尾のピリオドは修飾名（qualified name）として解釈されるため、コンパイルエラーになります。名前継続には\'...\'（3つのピリオド）を使用してください。',
        suggestion: `ピリオドを除去してください。サイズやキーワードが次行にある場合は1行に統合してください。`,
        codeSnippet: line.rawContent,
        correctedCode: corrected
      });
    }

    return issues;
  }

  /**
   * D仕様書のDS宣言型がcol22-23に誤配置されていないかチェック
   *
   * DSPEC_COLUMN_FIX.md 7.3:
   * 宣言型フィールドはcol24-25である（col22-23ではない）。
   *   col22: External Description (E/空白)
   *   col23: 予約/空白
   *   col24-25: 宣言型 (DS, PR, PI, S, C)
   *
   * 間違い例:
   *   D mapArr        DS                    DIM(4096)
   * ここで'DS'がcol22-23にある → コンパイラはDSを正しく認識できない
   */
  private checkDSpecDeclTypeMisplaced(line: ParsedLine): Issue[] {
    const issues: Issue[] = [];
    if (line.rawContent.length < 24) return issues;

    // col21（名前フィールド最終桁）が埋まっている場合、col22以降の文字は
    // 名前のあふれであり宣言型の誤配置ではない → checkDSpecBlankFieldsに委ねる
    if (line.rawContent[20] !== ' ') return issues;

    // col22-23（idx21-22）に宣言型が誤って配置されていないか
    const col22_23 = line.rawContent.substring(21, 23);
    const col22_23Trimmed = col22_23.trim().toUpperCase();

    // col22-23にDS/PR/PIがある場合
    if (['DS', 'PR', 'PI'].includes(col22_23Trimmed)) {
      // col24-25（idx23-24）が空白かどうか確認
      const col24_25 = line.rawContent.length >= 25 ? line.rawContent.substring(23, 25).trim() : '';

      if (col24_25.length === 0) {
        // col22-23に宣言型があり、col24-25が空白 → 誤配置の可能性大
        // 修正コード生成: col22-23を空白にし、col24-25に宣言型を移動
        const raw = line.rawContent;
        const padded = raw.padEnd(25);
        const corrected = padded.substring(0, 21) + '  ' + col22_23Trimmed.padEnd(2) + padded.substring(25);
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 22,
          endColumn: 25,
          message: `D仕様書の宣言型'${col22_23Trimmed}'がcol22-23に配置されています。正しくはcol24-25です。`,
          rule: 'D_SPEC_DECL_TYPE_MISPLACED',
          ruleDescription: '宣言型（DS/PR/PI/S/C）はcol24-25に配置する必要があります。col22は外部記述(E/空白)、col23は予約フィールドです。col22-23に宣言型を置くとコンパイラが正しく認識できません（RNF3703等）。',
          suggestion: `'${col22_23Trimmed}'をcol24-25に移動してください。名前フィールド（col7-21、15桁）の長さが足りない可能性があります。`,
          codeSnippet: line.rawContent,
          correctedCode: corrected
        });
      }
    }

    // col22-23にS/Cが1文字ある場合（col22にS/Cがあるケース）
    if (line.rawContent.length >= 23) {
      const col22 = line.rawContent[21];
      const col23 = line.rawContent[22];
      if (('S' === col22.toUpperCase() || 'C' === col22.toUpperCase()) && col23 === ' ') {
        const col24 = line.rawContent.length >= 24 ? line.rawContent[23] : ' ';
        if (col24 === ' ') {
          // col22にS/Cがあり、col23-24が空白 → col22に誤配置
          // ただしcol22='E'は正常（外部記述）なので除外
          if (col22.toUpperCase() !== 'E') {
            // 修正コード生成: col22を空白にし、col24に宣言型を移動
            const raw = line.rawContent;
            const padded = raw.padEnd(25);
            const corrected = padded.substring(0, 21) + '  ' + col22.toUpperCase() + ' ' + padded.substring(25);
            issues.push({
              severity: 'error',
              category: 'structure',
              line: line.lineNumber,
              column: 22,
              endColumn: 25,
              message: `D仕様書の宣言型'${col22.toUpperCase()}'がcol22に配置されています。正しくはcol24です。`,
              rule: 'D_SPEC_DECL_TYPE_MISPLACED',
              ruleDescription: '1文字の宣言型（S/C）はcol24に配置する必要があります。col22は外部記述フィールドです。',
              suggestion: `'${col22.toUpperCase()}'をcol24に移動してください。名前フィールドの桁位置を確認してください。`,
              codeSnippet: line.rawContent,
              correctedCode: corrected
            });
          }
        }
      }
    }

    return issues;
  }

  /**
   * D仕様書のcol22（外部記述）・col23（DS型）フィールドをチェック
   *
   * IBM ILE RPG Reference（7.4 dspec d22/d23）より:
   * - col22 (External Description): 'E'または空白のみ有効。
   *   DS/サブフィールドを外部記述として定義しない行では空白必須。
   * - col23 (Type of Data Structure): 空白/'S'(PSDS)/'U'(データ域DS)のみ有効。
   *   DSを定義しない行では空白必須。
   * - プロトタイプ・パラメータ定義で使用できる欄は7-21/24-25/33-39/40/41-42/44-80のみ。
   *   col22-23が非空白だとRNF3780（重大度20）になる。
   *
   * 特に、名前がcol21を超えてcol22に食み出すケース（例: col9開始の14文字名）は、
   * col33以降のフィールドが正規位置のままだと他のチェックでは検出できない。
   * col21が埋まっていてcol22に識別子文字が続く場合は名前あふれとして報告する。
   *
   * col22='E'の曖昧性解消:
   * - PR/PIパラメータ行（isPrPiParameter）: 'E'も空白必須違反なので名前あふれ／不正値として報告
   * - DS行でEXTNAME未指定かつ名前11文字以上: EXTNAME省略時は名前欄=ファイル名（最大10文字）
   *   なのでどちらの解釈でもエラー確定 → D_SPEC_EXTNAME_REQUIRED
   * - それ以外の'E'（外部記述サブフィールド等）: 正当コードと区別できないためスキップ
   */
  private checkDSpecBlankFields(line: ParsedLine, isPrPiParameter: boolean = false): Issue[] {
    const issues: Issue[] = [];
    const raw = line.rawContent;
    if (raw.length < 22) return issues;

    const col21 = raw[20];
    const col22 = raw[21];
    const col23 = raw.length >= 23 ? raw[22] : ' ';
    const declType = raw.length >= 25 ? raw.substring(23, 25).trim().toUpperCase() : '';
    const isNameChar = (c: string) => /[A-Z0-9_@#$]/i.test(c);

    // 宣言型誤配置パターン（DS/PR/PI/S/Cのcol22-23配置）はD_SPEC_DECL_TYPE_MISPLACEDが
    // 報告するため、col22/col23の値検証から除外して二重報告を避ける
    const col22_23 = raw.substring(21, 23).trim().toUpperCase();
    const col24 = raw.length >= 24 ? raw[23] : ' ';
    const isMisplacedPattern =
      (['DS', 'PR', 'PI'].includes(col22_23) && declType === '') ||
      (['S', 'C'].includes(col22.toUpperCase()) && col23 === ' ' && col24 === ' ');

    let overflowReported = false;
    const col22U = col22.toUpperCase();

    // PR/PIパラメータ定義行ではcol22は'E'でも不正（RNF3780: 空白必須）のため、
    // 'E'も名前あふれ・不正値の判定対象に含める
    if (col22 !== ' ' && (col22U !== 'E' || isPrPiParameter)) {
      if (col21 !== ' ' && isNameChar(col22)) {
        // 名前フィールドがcol21まで埋まり、col22に識別子文字が続く = 名前あふれ
        const nameStart = raw.substring(6).search(/\S/);
        const m = raw.substring(6 + nameStart).match(/^[A-Z0-9_@#$]+/i);
        const fullName = m ? m[0] : raw.substring(6, 22).trim();
        // 修正コード: `...`名前継続行 + 名前フィールドを空白にした元の行
        const nameEndIdx = 6 + nameStart + fullName.length;
        const contLine = raw.substring(0, 6) + ' '.repeat(nameStart) + fullName + '...';
        const restLine = raw.substring(0, 6) + ' '.repeat(nameEndIdx - 6) + raw.substring(nameEndIdx);
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 22,
          message: `D仕様書の名前'${fullName}'が名前フィールド（7-21桁）を超過しています（22桁目以降に食み出し）。`,
          rule: 'D_SPEC_NAME_OVERFLOW',
          ruleDescription: '名前フィールドは7-21桁の15桁固定です。22桁は外部記述（E/空白）、23桁はDS型（S/U/空白）であり、名前があふれるとパラメータ定義等でRNF3780（空白必須フィールドが非空白）になります。',
          suggestion: `名前を短縮してフィールド内（21桁まで）に収めるか、'...'名前継続構文を使用してください。`,
          codeSnippet: raw,
          correctedCode: contLine + '\n' + restLine
        });
        overflowReported = true;
      } else if (col22U === 'E') {
        // パラメータ行に意図的な'E'（外部記述指定）が置かれたケース
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 22,
          message: `PR/PIパラメータ定義行の22桁目に'E'があります。パラメータ定義では22桁は空白必須です。`,
          rule: 'D_SPEC_EXT_DESC_INVALID',
          ruleDescription: 'プロトタイプ・パラメータ定義で使用できる欄は7-21/24-25/33-39/40/41-42/44-80桁のみです。22桁が非空白だとRNF3780（重大度20）になります。',
          suggestion: '22桁目を空白にしてください。',
          codeSnippet: raw
        });
      } else {
        if (!isMisplacedPattern) {
          issues.push({
            severity: 'error',
            category: 'structure',
            line: line.lineNumber,
            column: 22,
            message: `D仕様書の外部記述フィールド（22桁）が不正です: '${col22}'`,
            rule: 'D_SPEC_EXT_DESC_INVALID',
            ruleDescription: '22桁目（External Description）に指定できるのは\'E\'（外部記述）または空白のみです。桁位置がずれている可能性があります。',
            suggestion: '22桁目を確認してください。名前や宣言型の桁位置がずれている可能性があります。',
            codeSnippet: raw
          });
        }
      }
    } else if (col22U === 'E' && declType === 'DS') {
      // 外部記述DS（22桁='E'）: EXTNAME未指定の場合、名前欄（7-21桁）がそのまま
      // 外部記述ファイル名として使われる（IBM Docs d22）。IBM iのファイル名は
      // 最大10文字なので、名前が11文字以上ならどちらの解釈でもコンパイル不能
      // （名前のあふれ、またはファイル名超過）であり確定で報告できる
      const keywords = raw.length > 43 ? raw.substring(43) : '';
      const hasExtName = /\bEXTNAME\s*\(/i.test(keywords);
      const nameTrimmed = raw.substring(6, 21).trim();
      if (!hasExtName && nameTrimmed.length >= 11) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 22,
          message: `外部記述DS（22桁='E'）でEXTNAMEがなく、名前'${nameTrimmed}'が11文字以上です。EXTNAME未指定時は名前欄がファイル名として使われますが、ファイル名は最大10文字です。`,
          rule: 'D_SPEC_EXTNAME_REQUIRED',
          ruleDescription: '22桁目に\'E\'を指定しEXTNAMEキーワードを省略した場合、名前欄（7-21桁）が外部記述ファイル名として使われます（最大10文字）。名前が11文字以上の場合、名前の22桁目への食み出し（\'E\'が名前の一部）か、EXTNAME指定漏れのどちらかであり、いずれもコンパイルエラーになります。',
          suggestion: `EXTNAME('ファイル名')を指定するか、名前が22桁目に食み出していないか確認してください。`,
          codeSnippet: raw
        });
      }
    }

    // col23（DS型）の検証。名前あふれ報告済みの行（あふれの続き）と
    // 宣言型誤配置パターン（D_SPEC_DECL_TYPE_MISPLACEDが報告）はスキップ
    if (!overflowReported && !isMisplacedPattern && col23 !== ' ') {
      if (!['S', 'U'].includes(col23.toUpperCase())) {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 23,
          message: `D仕様書のDS型フィールド（23桁）が不正です: '${col23}'`,
          rule: 'D_SPEC_DS_TYPE_INVALID',
          ruleDescription: '23桁目（Type of Data Structure）に指定できるのは\'S\'（PSDS）、\'U\'（データ域DS）または空白のみです。',
          suggestion: '23桁目を確認してください。桁位置がずれている可能性があります。',
          codeSnippet: raw
        });
      } else if (declType !== 'DS') {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 23,
          message: `D仕様書の23桁目に'${col23}'がありますが、この行はDS定義ではありません（24-25桁='${declType || '空白'}'）。`,
          rule: 'D_SPEC_DS_TYPE_INVALID',
          ruleDescription: '23桁目のDS型（S=PSDS/U=データ域DS）はDS定義行（24-25桁=DS）でのみ有効です。DS定義以外の行では空白必須です（RNF3780）。',
          suggestion: 'DS定義行であれば24-25桁に\'DS\'を指定し、そうでなければ23桁目を空白にしてください。',
          codeSnippet: raw
        });
      }
    }

    return issues;
  }

  /**
   * P仕様書の桁位置チェック
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkPSpecColumns(line: ParsedLine, checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // 6桁目が'P'であることを確認
    if (line.rawContent.length >= 6 && line.rawContent[5].toUpperCase() !== 'P') {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 6,
        message: 'P仕様書の6桁目は\'P\'である必要があります。',
        rule: 'P_SPEC_COL6',
        codeSnippet: line.rawContent
      });
    }

    // 名前継続行（...で終わる行）は桁位置チェックをスキップ
    // col81-100はコメント領域のため、col1-80のみで判定する。
    const pCodeArea = line.rawContent.substring(0, Math.min(80, line.rawContent.length)).trimEnd();
    if (pCodeArea.endsWith('...')) {
      return issues;
    }

    // 24桁目がBまたはEであることを確認（standardレベル以上）
    if (line.rawContent.length >= 24 && checkLevel !== 'basic') {
      const beginEnd = line.rawContent[23].toUpperCase();
      if (beginEnd !== 'B' && beginEnd !== 'E' && beginEnd !== ' ') {
        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: 24,
          message: `P仕様書の24桁目は'B'（開始）または'E'（終了）である必要があります: '${beginEnd}'`,
          rule: 'P_SPEC_BEGIN_END',
          codeSnippet: line.rawContent
        });
      }
    }

    return issues;
  }

  /**
   * C仕様書の桁位置チェック
   * @param line パース済み行
   * @param checkLevel チェックレベル
   * @returns 検出された問題の配列
   */
  private checkCSpecColumns(line: ParsedLine, checkLevel: CheckLevel): Issue[] {
    const issues: Issue[] = [];

    // 6桁目が'C'であることを確認
    if (line.rawContent.length >= 6 && line.rawContent[5].toUpperCase() !== 'C') {
      issues.push({
        severity: 'error',
        category: 'structure',
        line: line.lineNumber,
        column: 6,
        message: 'C仕様書の6桁目は\'C\'である必要があります。',
        rule: 'C_SPEC_COL6',
        codeSnippet: line.rawContent
      });
    }

    return issues;
  }

  /**
   * Check line length
   * @param lines Parsed lines array
   * @returns Detected issues array
   */
  private checkLineLength(lines: ParsedLine[]): Issue[] {
    const issues: Issue[] = [];
    const maxLength = 100;

    for (const line of lines) {
      // Calculate actual length considering DBCS if enabled
      const actualLength = this.considerDBCS
        ? DBCSHelper.calculateByteLength(line.rawContent)
        : line.rawContent.length;

      if (actualLength > maxLength) {
        let message = `Line length exceeds limit (${actualLength} > ${maxLength}).`;
        let suggestion = 'Split the line or use continuation lines.';

        // Add DBCS information if applicable
        if (this.considerDBCS && DBCSHelper.containsDBCS(line.rawContent)) {
          const analysis = DBCSHelper.analyzeString(line.rawContent);
          message += ` (Contains ${analysis.dbcsCount} DBCS characters with ${analysis.shiftCharacters} shift characters)`;
        }

        issues.push({
          severity: 'error',
          category: 'structure',
          line: line.lineNumber,
          column: maxLength + 1,
          message,
          rule: 'LINE_LENGTH',
          ruleDescription: 'A line must be at most 100 columns.',
          suggestion,
          codeSnippet: line.rawContent.substring(0, 50) + '...'
        });
      }
    }

    return issues;
  }

  /**
   * 注釈領域（col81-100）のDBCSバイト長チェック
   *
   * UTF-8ソースをCRTRPGMOD TGTCCSID(5035)でコンパイルする際、
   * 日本語(DBCS)文字はSO/SIフレーム付きEBCDICに変換される。
   * col81-100は20 EBCDICバイトの注釈領域であり、これを超過するとRNF3308エラーになる。
   *
   * @param lines パース済み行の配列
   * @returns 検出された問題の配列
   */
  private checkCommentArea(lines: ParsedLine[]): Issue[] {
    const issues: Issue[] = [];
    const maxCommentBytes = 20; // col81-100 = 20 EBCDIC bytes

    for (const line of lines) {
      // コメント行、80文字以下の行はスキップ
      if (line.isComment || line.rawContent.length <= 80) continue;

      // 固定形式仕様書行（H/F/D/P/I/C/O）のみ対象
      const specType = line.specificationType;
      if (!['H', 'F', 'D', 'P', 'I', 'C', 'O'].includes(specType)) continue;

      // col81以降（index 80+）を抽出
      const commentArea = line.rawContent.substring(80);
      if (commentArea.trim().length === 0) continue;

      // DBCS文字を含まない場合はASCIIのみ — 20文字以下なら問題なし
      if (!DBCSHelper.containsDBCS(commentArea)) continue;

      const byteLength = DBCSHelper.calculateByteLength(commentArea);
      if (byteLength > maxCommentBytes) {
        const analysis = DBCSHelper.analyzeString(commentArea);
        const corrected = line.rawContent.substring(0, 80);
        issues.push({
          severity: 'warning',
          category: 'structure',
          line: line.lineNumber,
          column: 81,
          message: `注釈領域(col81-100)のEBCDICバイト長が${byteLength}バイトで、上限${maxCommentBytes}バイトを超えています。TGTCCSID(5035)でコンパイルするとRNF3308エラーになる可能性があります。(DBCS ${analysis.dbcsCount}文字, SO/SI ${analysis.shiftCharacters}バイト)`,
          rule: 'COMMENT_DBCS_OVERFLOW',
          ruleDescription: 'col81-100はEBCDIC 5035で20バイトの注釈領域です。日本語(DBCS)文字はSO/SIフレーム付きで展開されるため、日本語のみの場合は最大9文字です。',
          suggestion: '注釈を短くしてください。日本語のみの場合は最大9文字、ASCII混在の場合は合計20 EBCDICバイト以内にしてください。',
          codeSnippet: line.rawContent,
          correctedCode: corrected
        });
      }
    }

    return issues;
  }

  /**
   * コメント行のEBCDICバイト長チェック（80バイト上限）
   *
   * 固定形式RPGのコメント行（col7='*' の固定形式コメント、または行頭が '//' の
   * 自由形式コメント）は、UTF-8→EBCDIC（例: CCSID 5035/1399）変換時に日本語
   * (DBCS)文字がSO(0x0E)/SI(0x0F)フレーム付き2バイトに展開されるため、見た目の
   * 桁数より長くなる。EBCDIC換算で80バイトを超えるとコンパイルリストが文字化けし、
   * 100バイトを超えるとCPYFRMSTMFがソースを切り捨てる。
   * 100バイト超は別途 LINE_LENGTH（error）が報告するため、ここでは二重報告を避け
   * 80バイト超〜100バイト以下のコメント行のみを warning として報告する。
   *
   * @param lines パース済み行の配列
   * @returns 検出された問題の配列
   */
  private checkCommentLineLength(lines: ParsedLine[]): Issue[] {
    const issues: Issue[] = [];
    const maxBytes = 80;
    const hardLimit = 100; // これを超える行は LINE_LENGTH（error）が報告するため除外

    for (const line of lines) {
      // コメント行のみ対象: col7='*'（固定形式）または行頭（先頭空白除く）が '//'（自由形式）
      const isCommentLine = line.isComment || line.rawContent.trimStart().startsWith('//');
      if (!isCommentLine) continue;

      // 末尾空白は意味を持たないため除外してEBCDICバイト長を計測（iconv実測と一致）
      const content = line.rawContent.trimEnd();
      const byteLength = DBCSHelper.calculateByteLength(content);

      // 80バイト以下は問題なし。100バイト超は LINE_LENGTH（error）に委ねる。
      if (byteLength <= maxBytes || byteLength > hardLimit) continue;

      const analysis = DBCSHelper.analyzeString(content);
      issues.push({
        severity: 'warning',
        category: 'structure',
        line: line.lineNumber,
        column: maxBytes + 1,
        message: `コメント行のEBCDICバイト長が${byteLength}バイトで、上限${maxBytes}バイトを超えています。TGTCCSID(5035)等でコンパイルするとコンパイルリストが文字化けする可能性があります。(DBCS ${analysis.dbcsCount}文字, SO/SI ${analysis.shiftCharacters}バイト)`,
        rule: 'COMMENT_LINE_EBCDIC_OVERFLOW',
        ruleDescription: '固定形式RPGのコメント行はEBCDIC換算で80バイト以内に収める必要があります。日本語(DBCS)文字はSO(0x0E)/SI(0x0F)フレーム付きで1文字2バイトに展開されるため、見た目の桁数より長くなります。80バイト超でコンパイルリストが文字化けし、100バイト超でCPYFRMSTMFがソースを切り捨てます。',
        suggestion: 'コメントを複数行に分割し、各行をEBCDIC換算で80バイト以内にしてください。',
        codeSnippet: line.rawContent
      });
    }

    return issues;
  }

  /**
   * コメント行以外（固定桁RPG・DDS）のEBCDICバイト長チェック（80バイト上限）
   *
   * コメント行は checkCommentLineLength が見る。RPGの桁81-100は注釈領域であり、
   * checkCommentArea が見るため、ここでは桁80までのコード部分だけを測る。
   *
   * @param lines パース済み行の配列
   * @returns 検出された問題の配列
   */
  private checkCodeLineLength(lines: ParsedLine[]): Issue[] {
    const issues: Issue[] = [];

    for (const line of lines) {
      // コンパイル時データ（桁1-2が '**'）以降はコードではない
      if (line.rawContent.startsWith('**')) break;
      if (line.isComment || line.rawContent.trimStart().startsWith('//')) continue;

      const content = line.specificationType === 'A'
        ? line.rawContent.trimEnd()
        : this.extractCodeArea(line.rawContent);
      const issue = this.checkSourceLineBytes(line, content);
      if (issue) issues.push(issue);
    }

    return issues;
  }

  /**
   * RPGの行から注釈領域を除いたコード部分を取り出す。
   *
   * 注釈は「文字数で桁81以降」のほか、実機のソースから変換したファイルでは
   * 「EBCDICのバイト位置で桁81以降」に置かれる。後者はDBCSがあると文字数では
   * 桁80以内に見えるため、2つ以上の空白の後がバイト位置81以降なら注釈とみなす。
   */
  private extractCodeArea(raw: string): string {
    const code = raw.substring(0, 80).trimEnd();
    for (const gap of code.matchAll(/\s{2,}/g)) {
      const end = gap.index! + gap[0].length;
      if (DBCSHelper.calculateByteLength(code.substring(0, end)) >= 80) {
        return code.substring(0, gap.index);
      }
    }
    return code;
  }

  /**
   * ソース行がEBCDIC換算で80バイトを超えていれば警告を作る。
   * 文字化けはDBCSが途中で切れて起きるため、DBCSを含まない行は対象外。
   * 行全体が100バイトを超える場合は LINE_LENGTH（error）に委ねる。
   */
  private checkSourceLineBytes(line: ParsedLine, content: string): Issue | null {
    const maxBytes = 80;
    const analysis = DBCSHelper.analyzeString(content);
    if (!analysis.containsDBCS || analysis.byteLength <= maxBytes) return null;
    if (DBCSHelper.calculateByteLength(line.rawContent) > 100) return null;

    return {
      severity: 'warning',
      category: 'structure',
      line: line.lineNumber,
      column: maxBytes + 1,
      message: `ソース行のEBCDICバイト長が${analysis.byteLength}バイトで、上限${maxBytes}バイトを超えています。コンパイルリストが文字化けする可能性があります。(DBCS ${analysis.dbcsCount}文字, SO/SI ${analysis.shiftCharacters}バイト)`,
      rule: 'SOURCE_LINE_EBCDIC_OVERFLOW',
      ruleDescription: '固定桁RPG（桁81以降の注釈領域を除く）・DDS・CLのソース行は、EBCDIC換算で80バイト以内に収める必要があります。日本語(DBCS)文字は1文字2バイトに、その並びごとにSO/SIの2バイトが加わるため、見た目の桁数より長くなります。',
      suggestion: '継続行に分けるか、リテラルや注釈を短くして、各行をEBCDIC換算で80バイト以内にしてください。',
      codeSnippet: line.rawContent
    };
  }
}