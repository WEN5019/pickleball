# 匹克球賽｜即時計分系統

- 賽事名稱：匹克球賽
- 作者：資通四勤 121271008 【林文皓】
- 觀眾頁：`https://WEN5019.github.io/pickleball/`
- 計分台：`https://WEN5019.github.io/pickleball/score.html`
- 規則測試頁：`https://WEN5019.github.io/pickleball/test.html`
- 計分員：`scorer@just.example`（密碼：老師統一規定的密碼）

GitHub 儲存庫：`https://github.com/WEN5019/pickleball`。網站使用 Firebase Realtime Database；部署後需在 Firebase Authentication 的授權網域新增 `WEN5019.github.io`，並在 Realtime Database 發布本專案的 `database.rules.json`。

## 系統架構

```mermaid
flowchart LR
  S[計分台 score.html / score.js] -->|電子郵件／密碼登入| A[Firebase Authentication]
  S -->|交易寫入事件與比分摘要| D[(Firebase Realtime Database)]
  D -->|onValue 即時訂閱| V[觀眾頁 index.html / app.js]
  V -->|只讀資料| D
```

每球由計分員在計分台選「這一球」的勝方。`score.js` 將該動作交給 `db.js`；`db.js` 在 Realtime Database 交易中讀取事件、用 `rules.js` 的 `replay` 重算狀態，再將新事件與比賽摘要一併寫入。觀眾頁透過 `onValue` 收到更新，重新顯示比分與發球方。接球方贏球時只切換發球權、不加分；發球方贏球才加一分。

## 資料結構

| 路徑 | 內容 |
| --- | --- |
| `/meta` | 賽事名稱、版本與最後更新時間 |
| `/teams/{teamId}` | 隊伍 ID、假隊名、選手假名 |
| `/matches/{matchId}` | 賽段、輪次、雙方隊伍、場地、狀態、首發球方、比分摘要、勝方與時間戳記 |
| `/events/{matchId}/{eventId}` | 一筆計分動作、序號、時間；包含開賽設定與每球勝方 |
| `/courts/{courtId}` | 兩個場地各自目前進行的比賽 ID，空閒時為 `null` |

排名、勝敗場數、得失分與總得分不存入資料庫；觀眾頁和計分台從已結束的循環賽事件重播狀態，再以 `rules.js` 的 `standings` 計算。比賽摘要是便於即時讀取的快照，正式狀態仍由事件紀錄重播得出。

## 安全性與 Firebase 設定

Realtime Database 規則內容如下：

```json
{
  "rules": {
    ".read": true,
    ".write": "auth != null",
    "matches": {
      "$matchId": {
        "status": {
          ".validate": "newData.isString() && (newData.val() === '未開始' || newData.val() === '進行中' || newData.val() === '已結束')"
        }
      }
    }
  }
}
```

所有人可以讀取觀眾頁所需資料，只有已登入的 Firebase 使用者能寫入；比賽狀態欄位限定為「未開始」、「進行中」、「已結束」。請在 Firebase Console 的 Realtime Database「規則」頁發布根目錄的 `database.rules.json` 內容。Authentication 應啟用電子郵件／密碼登入，並確認計分員帳號已存在。將 Pages 網域加入 Authentication 的「授權網域」。

`config.js` 的 Firebase Web 設定（包含 API key）是前端識別 Firebase 專案用的公開設定；真正的資料存取限制由 Authentication 與 Realtime Database Security Rules 執行，所以 config 可以隨靜態網站公開。登入密碼、服務帳戶私密金鑰、管理憑證都不可放進程式碼或 GitHub。此資料庫設定允許任何成功登入的 Firebase 帳號寫入；請只建立授權的計分員帳號。

## 匹克球計分規則

- 發球得分制：只有發球方贏球才得 1 分；接球方贏球只取得發球權。
- 一局先到 11 分且領先至少 2 分獲勝；三局兩勝。
- 觀眾頁顯示目前發球方。
- `rules.js`：`action.start`、`action.rallyWon` 建立計分動作；`canApply` 驗證動作是否合法；`replay` 從動作紀錄重播整場比賽並判斷局／賽結束；`describe` 產生觀眾文字；`roundRobin` 產生四隊六場循環賽；`standings` 計算循環賽排名。
- 排名比序：勝場數、同勝場隊伍間的小組對戰勝場、總得失分差、總得分、隊伍輸入順序。

## 測試紀錄

### 自動規則測試

`test.html` 會在瀏覽器載入後自動執行規則測試，列出各項結果與總數。最近一次已完成的規則測試紀錄為 **19 項通過**。

### 現場／跨視窗測試

下列需部署後用兩個視窗及實際 Firebase 設定手動確認；結果由使用者補充後再更新：

| 項目 | 結果 |
| --- | --- |
| 兩個視窗即時同步 | 待回報 |
| 手機離線後恢復連線 | 待回報 |
| 未登入不能寫入資料庫 | 待回報 |
| 接球方贏球後，分數不變，發球方標記換到另一邊 | 待回報 |
| 發球方贏球才加 1 分 | 待回報 |
| 復原一次「換發球」，發球權會回到原來那一方 | 待回報 |

## 本機預覽

此專案使用原生 HTML、CSS、JavaScript ES modules，不需建置工具。由於瀏覽器的 ES module 與 Firebase SDK 需要 HTTP(S)，請在專案根目錄啟動任一本機靜態伺服器，再開啟 `index.html` 或 `test.html`。

---

資通四勤 121271008 【林文皓】 · 版本 v2

