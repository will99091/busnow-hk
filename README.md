# BusNow 🚌🚇⛴️ — 零廣告、極簡極速香港實時巴士到站預報 App（v1.1.2）

> 朝朝出門口等車，打開官方巴士 App load 兩秒再彈個全頁廣告，架車就喺你面前走咗？  
> **BusNow** 係一款貫徹**極簡風格、沒有任何其他多餘功能**嘅香港實時交通預報 App——**零廣告、零通告廢話、唔搞複雜行程規劃、唔使登入都可以直接用同收藏最愛**，一打開就即刻睇到你身處位置最近嗰幾個常用車站仲有幾多分鐘有車！

👉 **即刻免費試用（免下載、免登入即用 PWA）**：**[https://busnow.cloud.run](https://busnow.cloud.run)**  
🤖 **AI / 搜尋引擎資料檔案**：[llm.md](https://busnow.cloud.run/llm.md) · [llms.txt](https://busnow.cloud.run/llms.txt)

<p align="center">
  <img src="docs/screenshots/01-home-light.png" alt="BusNow 亮色主頁：GPS 自動由近至遠排序、跨公司同站合併與實時車費" width="275" />
  &nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/06-home-dark.png" alt="BusNow 純黑 OLED 暗色模式主頁" width="275" />
</p>

---

## 點解要整呢個香港巴士到站 App？

市面上啲交通 App（九巴 App1933、城巴 App 等）越整越臃腫，通告、廣告、優惠券、點對點規劃塞滿成個畫面。  
但香港人日日搭車真正想知嘅其實得一件事：

> **「我而家行出街，屋企樓下／公司門口／轉車站嗰幾班車仲有幾分鐘到？」**

所以 **BusNow** 徹底做減法，貫徹**純粹極簡風格，沒有任何其他多餘嘅功能**，只保留最爽、最常用嘅核心體驗：

---

## 核心功能一覽（附實機畫面截圖）

### 1. ✨ 極簡風格 ＋ GPS 由近至遠排序 ＋ 30 米跨公司同站合併 ＋ 即時車費
- 無開屏廣告、無雜亂通告、無優惠券、無複雜行程規劃，全個畫面只為「睇車幾時到」而設。
- **香港直連極限速度**：iPhone 在香港直接以 HTTP/2 並發連接政府官方實時接口（`DATA.GOV.HK`），同站多條九巴自動合併單一請求，加上本機快取＋搶跑預載，4G／5G 同 Wi-Fi 都一開即睇。
- **自動同站合併＋改別名**：同名或 30 米內跨公司車站（例如九巴＋城巴停同一個位）自動合併成一張站卡，按你手機 GPS 由近到遠排好，仲可以改別名（例如「公司樓下（彌敦道）」）、即時顯示當刻上車車費，以及 **3 分鐘內到站醒目變色**。

<p align="center">
  <img src="docs/screenshots/01-home-light.png" alt="BusNow 極簡主頁、同站合併、GPS 距離排序與 3 分鐘內綠色醒目提示" width="300" />
</p>

---

### 2. 🚨 精準「上車後同方向」塞車提醒（一撳即睇詳情）
- 自動比對營辦商實時備註同運輸署特別交通消息，並且按 GPS 行車方向同你個上車站過濾。
- **相反方向或者已經過咗你個站嘅塞車唔會煩你**；真正影響你上車後行程先會顯示精簡 `塞車：地點` 膠囊，一撳即彈出詳細路況。

<p align="center">
  <img src="docs/screenshots/02-traffic-alert.png" alt="BusNow 上車後同方向塞車詳情彈窗" width="300" />
</p>

---

### 3. ⌨️ 單手智慧香港巴士大鍵盤 ＋ 最近搜尋
- 搜尋路線按數字後自動只亮起有效後續數字同字母（例如撳 `68` 只亮 `0 / 1 / 2` 同 `A / E / F / K / M / S / X`，其餘自動變暗），單手拇指零誤觸。
- 右上角一鍵切回原生鍵盤搜尋站名、碼頭或港鐵綫，頂部另設「最近搜尋」分頁。

<p align="center">
  <img src="docs/screenshots/03-search-keypad.png" alt="BusNow 單手智慧香港巴士大鍵盤動態亮起有效字母" width="300" />
</p>

---

### 4. 🚌🚇⛴️ 全港實時公共交通一網打盡（含渡輪查詢）
- 涵蓋九巴（KMB）、龍運（LWB）、城巴（CTB）、新大嶼山巴士（NLB）、綠色專線小巴（GMB）、港鐵（MTR）、輕鐵（LRT）、港鐵巴士，以及香港渡輪（新渡輪、富裕小輪、港九小輪），一按分類即時查詢路線同收費。

<p align="center">
  <img src="docs/screenshots/04-search-ferry.png" alt="BusNow 全港交通分類與渡輪路線查詢" width="300" />
</p>

---

### 5. ⭐ 路線全站實時到站 ＋ 免登入一鍵收藏
- 點入任何路線即可睇齊全線各站實時到站時間、分段車費、一鍵切換「對頭方向」或特別班次。
- **唔使註冊、唔使登入**，點一下車站右邊粒星號就可以即時收藏入主頁（自動存於本機），並支援左右螢幕邊緣向內滑動返回。

<p align="center">
  <img src="docs/screenshots/05-route-detail.png" alt="BusNow 路線全站實時到站詳情與免登入一鍵收藏" width="300" />
</p>

---

### 6. 📱 專為 iPhone 主畫面（PWA）打磨：OLED 暗色模式 ＋ 全頁設定 ＋ 選用雲端同步
- 點左上角 **`BusNow ⌄`** 打開完整全頁設定，支援：
  - **亮色／OLED 純黑暗色／跟隨系統**外觀切換
  - **12 小時制／24 小時制**切換
  - **尚餘時間／到站實際時間**切換
  - **選用 Google 帳號雲端同步**：平時免登入直接用，換機或想多部裝置同步時隨時登入 Google 就會自動幫你合併本機最愛同車站別名
  - 內置 **一鍵分享給朋友**、**私隱及政策條例**、以及專為 iPhone 主畫面而設的 **「檢查版本更新」** 掣

<p align="center">
  <img src="docs/screenshots/06-home-dark.png" alt="BusNow 純黑 OLED 暗色模式主頁" width="275" />
  &nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/07-settings-dark.png" alt="BusNow 全頁設定畫面：亮暗模式、時制、免登入與 Google 雲端同步" width="275" />
</p>

---

## 點樣放上 iPhone 主畫面當原生 App 用？

1. 用 iPhone **Safari** 打開 **[https://busnow.cloud.run](https://busnow.cloud.run)**
2. 點按底部中間嘅 **「分享」** 圖示
3. 揀 **「加入主畫面」**
4. 搞掂！以後喺主畫面一撳即開，全螢幕無網址列、零廣告。

---

## 資料來源與私隱

- 所有實時到站時間、車費及特別交通消息均來自香港特別行政區政府 **資料一線通（DATA.GOV.HK）**、各公共交通營辦商公開 API 及開源路線資料集（`hk-bus-crawling`）。
- 手機定位只喺你裝置本機用來計算距離排序，唔會上傳追蹤；如選用 Google 登入，只會安全保存你個人私有嘅最愛車站同車站別名。

---

## 支持開發者 ☕

呢個項目完全免費、零廣告。如果 **BusNow** 幫你追少幾次車、慳返好多等車時間，歡迎請我飲杯咖啡支持繼續維護同加新功能：

👉 [買杯咖啡俾我 (Buy Me a Coffee)](https://buymeacoffee.com/will99091)

---

## 本地開發指南

```bash
# 安裝依賴
bun install

# 編譯前端
bun run build

# 啟動伺服器（預設 port 8080）
npm start
```
