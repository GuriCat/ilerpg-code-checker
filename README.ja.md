# ILE-RPG&DSPF コード・チェッカー

ILE-RPGコードの文法とコーディング標準に準拠しているかを簡易的にチェックするMCPサーバーです。

## 概要

このMCPサーバーは、ILE-RPGのソースコードを解析し、以下のような問題を検出します：

- 仕様書の順序エラー
- 桁位置ルール違反
- 行継続の誤り
- 命名規約違反
- 非推奨機能の使用
- ベストプラクティス違反

## 機能

### チェック機能

1. **構造チェック**
   - 仕様書の順序（H→F→D→P→I→C→O）、Pプロシージャセクション対応
   - 各仕様書の桁位置ルール（H/F/D/P/C）
   - D仕様書の高度な検証（名前継続`...`、宣言タイプ配置、末尾ピリオド検出）
   - 行の長さ制限（最大100桁）
   - DBCS（2バイト文字セット）サポート（シフト文字考慮）

2. **文法チェック**
   - 行継続ルールの検証
   - 複数命令の1行記述禁止
   - /FREE と /END-FREE の対応
   - **FREE形式の正しい使用
   - 括弧・文字列リテラルの整合性チェック

3. **命名規約チェック**
   - 変数名、プロシージャ名の規約
   - 特殊文字の使用制限
   - 意味のある名前の推奨
   - 予約語チェック（strictレベル）

4. **ベストプラクティスチェック**
   - 16種の非推奨機能の検出（GOTO、TAG、MOVE、MOVEL、Z-ADD、Z-SUB等）
   - 数字付き標識（*IN01-*IN99）の使用警告
   - 完全自由形式の推奨
   - カスタムルールサポート

5. **よくあるエラー検出**
   - F仕様書のスペース不足
   - D仕様書の桁位置エラー（カラムシフト・ヒューリスティクス含む）
   - 継続行の誤り

### チェックレベル

- **basic**: 基本的なチェック（仕様書順序、重大な文法エラー）
- **standard**: 標準チェック（basicに加えて桁位置、行継続など）
- **strict**: 厳格チェック（standardに加えて命名規約、ベストプラクティス）

### 多言語サポート

- **英語 (en)**: デフォルト言語
- **日本語 (ja)**: すべてのメッセージとレポートで完全な日本語サポート

### DBCSサポート

`considerDBCS`オプションを有効にすると、DBCS文字列（日本語、中国語、韓国語）で使用されるシフトイン（SI）とシフトアウト（SO）文字を考慮します。これにより、DBCS文字が存在する場合でも正確な桁位置検証が可能になります。

日本語（DBCS）の並びが EBCDIC 換算で80バイト目と81バイト目の境界をまたぐと警告します（コメント行は `COMMENT_LINE_EBCDIC_OVERFLOW`、RPG・DDS・CL のそれ以外の行は `SOURCE_LINE_EBCDIC_OVERFLOW`）。DDS と SQLRPGLE でコンパイルリストが文字化けするためです。DDS では、並びが92バイト目以降で終わる場合も警告します。境界をまたぐのが SBCS だけなら、これらの警告は出ません。

#### コンパイルリストが文字化けする位置（実測）

コンパイルリストは、ソース行を決まったバイト位置で分けて印刷します。DBCS の並び（SO〜SI）がそこで分かれると、SO と SI が離れて文字化けします。UTF-8 のエディターには SO/SI が存在しないため、画面を見ても気づけません。次の表は、IBM i V7R5 で SO/SI の位置を1バイトずつ変えた試験ソースをコンパイルして確かめた結果です。

| DBCS の並びの位置（EBCDIC のバイト位置、SO/SI を含む） | DDS | SQLRPGLE（SQL プリコンパイラーのリスト） | RPGLE | CLLE |
|---|---|---|---|---|
| 80バイト目までに終わる | 正常 | 正常 | 正常 | 正常 |
| **80バイト目と81バイト目の境界をまたぐ** | **文字化け** | **文字化け** | 正常 | 正常 |
| 境界は SBCS で、81〜100バイト目に DBCS が収まる | 91まで正常、**92から欠ける** | 正常 | 正常 | 正常 |
| 101バイト目以降で終わる | **欠ける** | **欠ける** | **文字化け・欠ける** | 正常（折り返す） |

- 結果を決めるのは、DBCS の並びごとの開始位置と終了位置だけです。行の長さ、1行の中の並びの数、コメントかどうかは関係しませんでした。
- SQLRPGLE と RPGLE は固定桁（`/FREE` 内を含む）の結果です。`**FREE`（本ツールの対象外）では、RPGLE は試験した132バイトまで正常、SQLRPGLE は101バイト目から文字化けしました。
- DBCS の並びを SI まで含めて80バイト目までに収めれば、上のどの種類でも文字化けしません。
- 未確認: 他のリリース、PF・LF・PRTF、印刷物や5250画面での見え方（SSH で受け取ったコンパイル出力で判定）。

### カスタムルール

ユーザーはJSONファイルでカスタムベストプラクティスルールを定義できます。ルールは以下をサポート：
- パターンベースのマッチング（正規表現）
- カスタム重要度レベル
- 有効/無効機能
- ルールの説明と提案

## インストール

### 前提条件

- Node.js 18以上
- npm

### セットアップ

1. 依存関係のインストール：

```bash
cd /path/to/ilerpg-code-checker
npm install
```

2. ビルド：

```bash
npm run build
```

3. MCP設定ファイルへの追加：

#### IBM Bob IDE の場合

`c:\Users\user\AppData\Roaming\Bob-IDE\User\globalStorage\ibm.bob-code\settings\mcp_settings.json` に以下を追加：

```json
{
  "mcpServers": {
    "ilerpg-code-checker": {
      "command": "node",
      "args": ["<プロジェクトへのパス>\\build\\index.js"],
      "disabled": false,
      "alwaysAllow": [],
      "disabledTools": []
    }
  }
}
```

#### Claude Desktop の場合

Claude Desktop の MCP 設定ファイル（通常、macOS では `~/Library/Application Support/Claude/claude_desktop_config.json`、Windows では `%APPDATA%\Claude\claude_desktop_config.json`）に以下を追加：

```json
{
  "mcpServers": {
    "ilerpg-code-checker": {
      "command": "node",
      "args": ["<プロジェクトへのパス>/build/index.js"]
    }
  }
}
```

#### Cline (VS Code 拡張機能) の場合

VS Code の Cline MCP 設定に以下を追加：

```json
{
  "mcpServers": {
    "ilerpg-code-checker": {
      "command": "node",
      "args": ["<プロジェクトへのパス>/build/index.js"]
    }
  }
}
```

**注意:** `<プロジェクトへのパス>` を ilerpg-code-checker ディレクトリへの実際の絶対パスに置き換えてください。

## 使用方法

### MCPツール

**トークン効率化に関する注意:** ファイルをチェックする場合は、`check_rpg_code`よりも`check_rpg_file`の使用を推奨します。`check_rpg_file`ツールはサーバー側でファイルを直接読み込むため、`check_rpg_code`でコード全体を渡す場合と比較してトークン使用量を大幅に削減できます。特に大きなファイルや複数のファイルをチェックする場合に重要です。

#### 1. check_rpg_code

RPGソースコード全体をチェックします。**注意:** トークン効率を向上させるため、ファイルをチェックする場合は`check_rpg_file`の使用を検討してください。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_rpg_code",
  arguments: {
    code: "H DFTACTGRP(*NO)\n...",
    checkLevel: "standard",  // "basic" | "standard" | "strict"
    language: "ja",          // "en" | "ja"
    considerDBCS: false,     // DBCS シフト文字を考慮する場合は true
    customRulesPath: "./custom-rules.json"  // オプション
  }
})
```

**戻り値:**
```json
{
  "valid": false,
  "issues": [
    {
      "severity": "error",
      "category": "structure",
      "line": 10,
      "column": 7,
      "message": "仕様書の順序が不正です...",
      "rule": "SPEC_ORDER",
      "suggestion": "..."
    }
  ],
  "summary": {
    "totalIssues": 5,
    "errors": 2,
    "warnings": 2,
    "infos": 1,
    "checkedLines": 100
  }
}
```

#### 2. check_specification_order

仕様書の順序のみをチェックします。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_specification_order",
  arguments: {
    code: "H DFTACTGRP(*NO)\n...",
    language: "ja"  // "en" | "ja"
  }
})
```

#### 3. check_column_positions

桁位置ルールをチェックします。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_column_positions",
  arguments: {
    code: "H DFTACTGRP(*NO)\n...",
    language: "ja",       // "en" | "ja"
    considerDBCS: false   // DBCS シフト文字を考慮する場合は true
  }
})
```

#### 4. check_naming_conventions

命名規約をチェックします。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_naming_conventions",
  arguments: {
    code: "D MyVar           S             10A\n...",
    language: "ja"  // "en" | "ja"
  }
})
```

#### 5. check_best_practices

ベストプラクティスをチェックします。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_best_practices",
  arguments: {
    code: "C                   GOTO      Label\n...",
    language: "ja",                         // "en" | "ja"
    customRulesPath: "./custom-rules.json"  // オプション
  }
})
```

#### 6. check_rpg_file

ファイル単位でチェックします。**推奨:** このツールは、サーバー側でファイルを直接読み込むため、`check_rpg_code`よりもトークン使用量を削減できます。

```typescript
use_mcp_tool({
  server_name: "ilerpg-code-checker",
  tool_name: "check_rpg_file",
  arguments: {
    filePath: "//your-server/path/to/your-file.rpg",
    checkLevel: "standard",
    language: "ja",          // "en" | "ja"
    considerDBCS: false,     // DBCS シフト文字を考慮する場合は true
    customRulesPath: "./custom-rules.json"  // オプション
  }
})
```

## カスタムルール

JSONファイルを作成してカスタムベストプラクティスルールを定義できます：

```json
{
  "rules": [
    {
      "id": "no-select-all",
      "name": "SELECT * を避ける",
      "description": "SELECT * の使用は推奨されません",
      "pattern": "SELECT\\s+\\*",
      "severity": "warning",
      "suggestion": "カラム名を明示的に指定してください",
      "enabled": true
    },
    {
      "id": "require-error-handling",
      "name": "エラー処理必須",
      "description": "すべてのファイル操作にはエラー処理が必要です",
      "pattern": "CHAIN|READ|WRITE|UPDATE|DELETE",
      "severity": "info",
      "suggestion": "%ERROR または *IN99 でエラー処理を追加してください",
      "enabled": true
    }
  ]
}
```

### カスタムルールのプロパティ

- `id`: ルールの一意識別子
- `name`: 表示名
- `description`: 詳細説明
- `pattern`: マッチする正規表現パターン
- `severity`: "error" | "warning" | "info"
- `suggestion`: 問題を修正するための推奨事項
- `enabled`: true | false

## 検出される問題の例

### 構造エラー

```text
F仕様書
H仕様書  ← エラー: H仕様書はF仕様書より前に配置する必要があります
```

### 桁位置エラー

```text
D MyVariable    S             10A  ← エラー: 変数名が正しい桁位置にありません
```

### 行継続エラー

```text
D MyLongVariableName
D-                    S             10A  ← エラー: 継続行の仕様書タイプが一致しません
```

### 命名規約違反

```text
D x               S             10A  ← 警告: 変数名が短すぎます
D 1stVar          S             10A  ← エラー: 変数名は数字で始められません
```

### 非推奨機能

```text
C                   GOTO      Label  ← 警告: GOTOは非推奨です
C     Label        TAG
```

### DBCS の例

`considerDBCS: true` の場合：

```text
D MyVar           S             10A   INZ('日本語')
  ↑ 桁位置チェックでシフト文字を正しく考慮します
```

## 開発

### プロジェクト構造

```
ilerpg-code-checker/
├── package.json
├── tsconfig.json
├── README.md                 # ドキュメント（英語）
├── README.ja.md              # ドキュメント（日本語）
├── DESIGN.md                 # アーキテクチャ・設計ドキュメント
├── custom-rules.example.json # カスタムルールの例
├── src/
│   ├── index.ts              # MCP サーバーエントリーポイント
│   ├── orchestrator.ts       # チェックオーケストレーション
│   ├── parser/
│   │   ├── rpg-parser.ts     # RPG コードパーサー
│   │   └── line-analyzer.ts  # 行解析
│   ├── checkers/
│   │   ├── structure-checker.ts     # 仕様書順序・桁位置検証
│   │   ├── syntax-checker.ts        # 文法・書式検証
│   │   ├── naming-checker.ts        # 命名規約検証
│   │   ├── best-practice-checker.ts # 非推奨機能・ベストプラクティス
│   │   └── common-errors-checker.ts # よくあるエラーパターン
│   ├── i18n/
│   │   └── messages.ts       # 多言語メッセージ（en/ja）
│   ├── config/
│   │   └── custom-rules.ts   # カスタムルールマネージャー
│   ├── types/
│   │   └── index.ts          # 型定義
│   └── utils/
│       ├── file-reader.ts    # ファイルI/O操作
│       ├── reporter.ts       # レポートフォーマット
│       └── dbcs-helper.ts    # DBCS サポートユーティリティ
└── build/                    # コンパイル出力
```

### ビルド

```bash
npm run build
```

### 開発モード（自動ビルド）

```bash
npm run watch
```

## トラブルシューティング

### MCPサーバーが起動しない

1. Node.jsのバージョンを確認：`node --version`（18以上が必要）
2. ビルドが完了しているか確認：`build/index.js`が存在するか
3. MCP設定ファイルのパスが正しいか確認

### チェック結果が表示されない

1. ソースコードのエンコーディングを確認（UTF-8推奨）
2. ファイルパスが正しいか確認
3. MCPサーバーのログを確認

## ライセンス

MIT

## 作成者

guricat

## バージョン

0.0.20

## 更新履歴

### 0.0.20 (2026-12-25)
- `COMMENT_LINE_EBCDIC_OVERFLOW` と `SOURCE_LINE_EBCDIC_OVERFLOW` の判定を、行の長さから **DBCS の並びごとの開始・終了位置**に変更
  - IBM i V7R5 で SO/SI の位置を変えながらコンパイルリストを実測した。文字化けするのは、DBCS の並びが80バイト目と81バイト目の境界をまたぐ場合（DDS と、SQLRPGLE の SQL プリコンパイラーのリスト）。RPGLE と CLLE のリストはそこでは化けなかったが、後で SQLRPGLE に変えても化けないよう同じ基準にする
  - DDS では、DBCS の並びが92バイト目以降で終わる場合も報告する（リストで途中から欠けるため）
  - 報告しなくなった行: 境界をまたぐのが SBCS だけの、80バイトを超える行（SBCS だけのコメント行や、RPG の桁81-100に収まる日本語の注釈を含む）
  - 100バイトを超える行は従来どおり `LINE_LENGTH`（error）
  - CL のコメント行のルール名を `COMMENT_LINE_EBCDIC_OVERFLOW` に変更（従来は `SOURCE_LINE_EBCDIC_OVERFLOW`）
- 実測結果を README に記載（「コンパイルリストが文字化けする位置」）
- 回帰テスト `tests/test-dbcs-boundary.mjs` を追加（SO/SI の位置・並びの数・行の種類の組み合わせ1,867件）。サンプル5本の error 0件を維持。社内の実ソース1,141本で、不要な警告が261件減り、新たに警告される行はなし

### 0.0.19 (2026-12-25)
- コメント行以外の EBCDIC 80バイト超過検出を追加: `SOURCE_LINE_EBCDIC_OVERFLOW`（warning、DBCS考慮が有効な場合のみ）
  - 対象は固定桁 RPG（`/free` 内を含む）・DDS・CL。80バイトを超えるとコンパイルリストが文字化けする
  - 日本語（DBCS）を含む行だけを報告する。RPG の桁81以降の注釈領域とコンパイル時データは対象外。100バイト超は従来どおり `LINE_LENGTH`（error）
- CL ソース（拡張子 `.clle` / `.clp` / `.cl`、または最初の文が `PGM`）に対応。行の長さだけを検査する。従来は RPG の規則（`D_SPEC_*`、`SPEC_ORDER` 等）が適用され、大量の誤検出が出ていた
- 回帰テスト `tests/test-source-ebcdic.mjs` を追加。サンプル5本の error 0件を維持。社内の実ソース1,141本を新旧で比較し、RPG・DDS で増えたのは80バイトを超える2行のみ

### 0.0.18 (2026-12-25)
- DBCSHelper の **DBCS 文字の判定漏れを修正**: `※` `→` `■` `○` などの記号、罫線、ギリシャ文字、ロシア文字、`①` などの丸数字、`×` `÷` などが1バイトとして数えられていた。サロゲートペアの漢字（`𠮷` など）も1バイト文字2つと数えられていた
  - 過小計算（`→` = 1、正しくは4バイト）だけでなく、DBCS の並びの途中にあると SO/SI を余分に数える過大計算（`在庫→出庫` = 13、正しくは12バイト）も起きていた
  - DBCS の範囲を列挙する方式から、1バイトになる文字を列挙して残りをすべて DBCS とみなす方式に変更。半角カタカナは従来どおり1バイト
- 影響した検査（見逃しと誤検出の両方）: `LINE_LENGTH` / `COMMENT_DBCS_OVERFLOW` / `COMMENT_LINE_EBCDIC_OVERFLOW` / `DSPF_DBCS_POSITION_SHIFT`（DBCS考慮が有効な場合）、`DSPF_FIELD_OVERLAP` の定数の表示長（常時）
- 回帰テスト `tests/test-dbcs-length.mjs` を追加。サンプル5本の error 0件を維持。社内の実ソース804本を新旧で比較し、差は2件のみ（見逃しの解消1件、誤検出の解消1件）

### 0.0.17 (2026-08-07)
- サーバーが名乗るバージョンを package.json から実行時に取得するよう変更
  - `src/index.ts` のハードコード（`'0.0.15'`）が v0.0.16 で更新漏れとなり、package.json（0.0.16）とサーバー表記（0.0.15）が食い違っていた（利用側プロジェクトからの指摘）。今後は package.json の version のみ更新すればよい
- 依存パッケージの脆弱性を解消（`npm audit` 8件 → 0件）
  - @modelcontextprotocol/sdk 1.25.3 → 1.30.0（GHSA-345p-7cg4-v4c7: 共有トランスポート再利用によるクライアント間データ漏えい）ほか、推移的依存（hono / @hono/node-server / fast-uri / path-to-regexp / ajv / body-parser）を更新。いずれも semver 互換範囲内のため package-lock.json のみの変更
- チェックロジックに変更なし。回帰テスト4本合格、サンプル5本の error 0件を維持

### 0.0.16 (2026-06-16)
- コメント行の EBCDIC 80バイト超過検出を追加: `COMMENT_LINE_EBCDIC_OVERFLOW`（warning、DBCS考慮が有効な場合のみ）
  - 日本語（DBCS）を含むコメント行が EBCDIC 換算で80〜100バイトになるケースが全チェックを素通りしていた（checkLineLength は100バイト超のみ error、checkCommentArea は桁81-100領域のみ対象でコメント行はスキップ。実例: 86バイトの `//` コメント行）
  - `//` フリーフォームコメントは桁7≠`'*'` のため isComment 判定から漏れる盲点があり、コメント行判定を「桁7=`'*'` または行頭 `//`」に拡張
  - 80バイト超はコンパイルリストの文字化け、100バイト超は CPYFRMSTMF によるソース切り捨ての実害がある。100バイト超は既存の LINE_LENGTH（error）に委譲して二重報告を回避
- 回帰テスト `tests/test-comment-ebcdic.mjs` を追加。サンプル5本の error 0件を維持

### 0.0.15 (2026-06-16)
- リポジトリ整理（チェッカーの検出ロジックに変更なし）
  - サンプル用ディレクトリ名のタイプミスを修正（`saples/` → `samples/`）
  - テストスクリプト3本（test-samples / test-dspec-overflow / test-dspf-overlap）を `tests/` に集約。単一ソース検証ヘルパー `tests/check-one.mjs <path>` を追加
- サンプルソースをサニタイズ＋圧縮（合計約4660行→約1500行）
  - 実題材を想起させないよう中立化し、`SAMPLE01`〜`SAMPLE05` にリネーム。アルゴリズム本体はダミー化、識別子・コメントも汎用化
  - 桁位置チェックの価値である**RPG構文の多様性は温存**し、全5本が**コンパイル相当（error 0件）**であることを維持
  - 同梱ドキュメントの proprietary 参照もサニタイズ（汎用RPG/EBCDIC知識は保持）

### 0.0.14 (2026-06-12)
- DSPF_FIELD_OVERLAP に**先頭属性バイトの衝突**検出を追加（実例: AITNTCFGD.dspf CTLWIN 行4 — `'状態:'`(4,2)=7バイト col2-8 と `'テナント'`(4,9) はデータ自体は隣接で重ならないのに CPD7866 が出た）
  - 5250では各フィールドの開始位置の**直前1桁を先頭属性バイトが占有**するため、前フィールドのデータ末尾と次フィールドのデータ開始の間に最低1桁の空きが必要。ギャップ0（end+1 から開始）は属性バイトが前フィールドのデータに乗り CPD7866 になる。判定を `next.col <= current.endCol` から `next.col <= current.endCol + 1` に拡張し、属性バイト衝突の場合は専用メッセージで報告
  - ギャップ1（end+2 から開始）は属性バイトが空き桁に収まるため正常（誤検出しない）
- DBCSHelper の**半角カタカナ誤分類を修正**: U+FF00-FFEF を一括で DBCS 扱いしていたため、半角カタカナ（U+FF61-FF9F、EBCDIC 5026/5035 ではコードページ290の SBCS=1バイト）のバイト長を2倍に過大計上していた。属性バイト判定の追加で `'日次ﾄｰｸﾝ上限 (0=無制限):'`（AIOPSD.dspf）が偽陽性化したことで発覚。半角形（U+FF61-FFDC, U+FFE8-FFEE）を SBCS に修正
- 回帰テストに5ケース追加（DBCS定数の属性バイト衝突/ギャップ1正常/SBCS定数直後のフィールド開始/同修正後/半角カタカナ含み定数）。社内の正常コンパイル済み実ソース（DSPF 10ファイル）で偽陽性0件を検証。なお検証中に編集中の AITNTCFGD CTLWIN の `CWOPT`(14,12) を真陽性として検出（`'選択 ==>'` の `>` col11 と属性バイト衝突）

### 0.0.13 (2026-06-11)
- DSPF_FIELD_OVERLAP（CPD7866相当）の検出漏れを解消（実例: AIADMND.dspf TENFTR の無条件定数 `'F3/12=戻る  F5=再表示'` と標識77付き定数 `'F6=追加'` の重なりが未検出だった）
  - **定数（リテラル）を重なり判定の対象に追加**: 従来は名前付きフィールドのみ対象で、定数同士・定数とフィールドの重なり（CPD7866の典型パターン）が全て素通りだった。表示長はEBCDIC変換後のバイト長（DBCS n文字 = SO/SI込みで 2n+2 バイト）で確定計算。`'+'`（次行の最初の非ブランクから継続）/`'-'`（次行の桁45から継続）の定数継続行にも対応
  - **標識除外を「両方標識付きの場合のみ」に変更**: 従来は片方でも標識付きだと判定をスキップしていたが、CPD7866は「条件づけの指定のない別のフィールド」との重なり。77/N77 のような排他表示同士（CPD7865相当・意図的）のみ除外し、片方が無条件なら報告する
- DBCSHelper に CJK記号・句読点（U+3000-303F: 全角スペース、「」、。・等）を DBCS として追加（従来はバイト長を過小評価していた）
- 回帰テスト `test-dspf-overlap.mjs` を追加（修正前AIADMNDの重なり検出/修正後0件/排他表示の非検出/継続リテラル長）。社内の正常コンパイル済み実ソース（DSPF 10ファイル）で偽陽性0件、全RPGソースで検出結果の変化なしを検証

### 0.0.12 (2026-06-11)
- 桁22='E' の曖昧性を文脈で解消し、v0.0.11で検出対象外だった「あふれた名前の末尾がちょうど `E` で桁22に落ちるケース」の大部分を検出可能に
  - **PR/PIパラメータ行**: PR/PI宣言以降の宣言型空白のD行をパラメータとして追跡。パラメータ定義では桁22は `E` であっても空白必須（RNF3780）のため、`E` も名前あふれ（D_SPEC_NAME_OVERFLOW）または不正値（D_SPEC_EXT_DESC_INVALID）として確定報告
  - **外部記述DS行**: `E` + EXTNAME未指定 + 名前11文字以上は、EXTNAME省略時に名前欄がファイル名（最大10文字）として使われるためどちらの解釈でもコンパイル不能 → 新ルール `D_SPEC_EXTNAME_REQUIRED`（error）で報告
  - PR/PIブロック外のサブフィールド等の `E`（外部記述サブフィールド）は正当コードと区別できないため引き続き検出対象外
- 回帰テストを20ケースに拡充（PR/PIブロック文脈の複数行ケースを追加）。社内の正常コンパイル済み実ソース全体で偽陽性0件を検証

### 0.0.11 (2026-06-11)
- D仕様書の名前あふれ検出を追加: `D_SPEC_NAME_OVERFLOW`（error）
  - 名前が名前フィールド（桁7-21）を超えて桁22以降に食み出すケース（例: 桁9開始の14文字名）を検出。後続フィールドが正規位置のままだと従来のチェックでは検出不能だった（実例: AIMONR.sqlrpgle の `P_DBC_CONSUMED` で RNF3780 重大度20）
  - 修正コードとして `...` 名前継続形式の Before/After を提示
- 桁22（外部記述）・桁23（DS型）の値検証を追加: `D_SPEC_EXT_DESC_INVALID` / `D_SPEC_DS_TYPE_INVALID`（error）
  - IBM ILE RPG Reference に基づき、桁22は `E`/空白のみ、桁23は `S`（PSDS）/`U`（データ域DS）/空白のみ有効。DS定義行以外で非空白の場合は RNF3780 になるため error として報告
  - 桁23に S/U があるのに桁24-25が `DS` でないケースも検出
- D_SPEC_DECL_TYPE_MISPLACED は桁21（名前フィールド最終桁）が埋まっている行では報告しないよう調整（名前あふれとして報告するため）
- 社内の正常コンパイル確認済み実ソース全体で偽陽性0件を検証。回帰テスト `test-dspec-overflow.mjs` を追加

### 0.0.10 (2026-06-07)
- 誤検出だった F_SPEC_SPACING チェックを削除（正常なコードを誤って指摘していた）
  - F仕様の桁17は File Type フィールド（I/O/U/C）であり「ファイル名の後のスペース」ではない。10桁ぴったりのファイル名（例 `AICHATHSTD`）の直後にFile Type文字が来るのは正常でコンパイルも成功する
- D_SPEC_NAME_POSITION を `warning` から `info` に降格
  - 桁7/桁8開始の規則はスタイル推奨であってコンパイル要件ではない。桁7-21の範囲内であればどこから始めても正常コンパイルされる
- 社内の正常コンパイル確認済み実ソース（*.sqlrpgle / *.dspf）で検証: standard/strict 両レベルで error 0 / warning 0

### 0.0.9 (2026-06-06)
- INDICATOR_USAGE（数字付き標識）チェックの偽陽性（false positive）を修正
  - F仕様 `OFLIND(*INxx)`（PRINTERオーバーフロー標識）を警告対象から除外（`*INxx`が言語仕様上必須で名前付き化不可のため）
  - コメント行（桁7が`*`の`F*`/`C*`/`D*`等）内の`*INxx`文字列に反応しないよう除外

### 0.0.8 (2026-06-06)
- 表示名を「ILE-RPG&DSPF Code Checker」に変更（内部識別子は不変）
- DSPF/DDS A仕様の桁解析をIBM公式DDS桁定義（名前19-28/長さ30-34/行39-41/列42-44）に整合させ、偽陽性（false positive）を解消
- フィールド重なり判定をレコード様式(R)単位に分離
- A仕様を括弧/クォート対応チェックの対象外に（DDSは継続規則が異なるため）
- WINDOW定義/参照を区別し、OVERLAY単独形（括弧なし）を検出
- DBCS位置シフト警告を固定桁領域(桁1-44)限定に
- CNTFLD（連続フィールド）を行幅超過チェックから除外

### 0.0.7 (2026-02-12)
- WCA4iテストケースの偽陽性（false positive）を修正
- パーサーの継続行処理のロバスト性を改善
- Pプロシージャセクション内のSPEC_ORDER偽陽性を修正

### 0.0.6 (2026-02-12)
- D仕様書のPhase 9コンパイル検出項目を追加
- 名前継続構文（`...`）の処理
- 宣言タイプの誤配置検出（桁22-23 vs 正しい桁24-25）
- フィールド名末尾のピリオド検出（RNF0622/RNF0623）
- サイズフィールドへのキーワード混入を検出するカラムシフト・ヒューリスティクス

### 0.0.5 (2026-02-12)
- D仕様書の桁位置検証を強化
- 各仕様書のより堅牢な桁位置チェック
- エラーメッセージと提案の改善

### 0.0.4 (2026-01-25)
- 完全自由形式（**FREE）の検出
- ツール説明文のトークン効率改善
- 行長チェック前の**FREE検出を修正

### 0.0.3 (2026-01-25)
- 完全自由形式の検出サポートを追加
- ツール説明文のトークン効率改善
- 「ILE RPG Code Checker」に名称変更
- 起動メッセージにバージョン番号を追加

### 0.0.2 (2026-01-25)
- ドキュメントの更新
- タイトルを「ILE-RPG コーディング・チェッカー」から「ILE-RPG コード・チェッカー」に変更
- 説明文を「文法とコーディング標準」に更新
- 例示のセンシティブ情報をマスク
- DBCS の例を日本語変数名から INZ を使用する形式に修正

### 0.0.1 (2026-01-25)
- 初版リリース
- 基本的なチェック機能の実装
- 6つのMCPツールの提供
- 多言語サポート（英語/日本語）
- DBCS文字サポート
- カスタムルール機能

## 参考資料

- IBM i Information Center - ILE RPG Reference

## サポート

問題や質問がある場合は、プロジェクトのIssueトラッカーに報告してください。