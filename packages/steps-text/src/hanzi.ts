/**
 * Small character tables for telling Chinese scripts and Japanese apart
 * without a dictionary. Written for this project; they cover common
 * characters, not every one.
 */

/**
 * Common traditional characters whose simplified form is a different code
 * point (們 → 们). A character used unchanged in both scripts is not listed,
 * so ordinary shared characters never count as evidence either way.
 */
const TRADITIONAL_ONLY =
  "這個們來時會對說國學過動現與發經進後實見業關點問題長開為麼還機從頭當區應體電話門無氣給樣種東車書號頁風飛馬魚鳥麥黃齊龍龜" +
  "語詞讀寫聽買賣錢銀鐵鋼鍵錯鐘鏡閉間聞闆陽陰隊際險隨難雙雜雞離雲電靈頂順須預領額顏顯飯飲館駕驗髮鬥鬧鮮鳳鳴麗黨齒" +
  "億優儲兒兩剛劃劇劍勞勢勝協單衛卻參叢嗎嚴團園圍圖圓場塊壓壞壯聲處備夠夢奪奮婦媽孫審寶將專尋導層屬島嶺幣師帶幫廣廳廢張強彈錄彥徑態慣慶憂憶懷戰戲戶" +
  "拋挾掃掛採換揚損搖擁擇擊擔據擴攝敗敵數斷晝暫曆條構槍樂樓標樹橋檢歡歲歷歸殘殺漢湯溝滅滿漁漲潔潛澤濃濕濟灣灑災爐爭牆狀獨獲環瑪產畫異瘋盡監盤眾睜碼確礎禮禱稅稱穩窮竊競筆節範築簡籃籠類糧紀約紅紙級純紛細終組結絕統絲綠維綱網緊線練縣總績織繼續罰羅義習聯肅腦腳臉臨舉艦藝薦藥蘇蘭蟲術裝裡複規視親覺覽觀計訂認討訓託記許設訪證評識詩試該詳誌誤誰課調談請論諸講謝議護變讓豐貝負財貢貧貨販責貴費賀資賓賞賢質購賽趕趨跡踐蹤躍軌軍軟較載輕輛輩輪輸辦農迴連遊運達違遠適遲選遺邊郵鄉醫釋針鈴鉛銷鋒鋪鏈閃閒閣闊陣陸陳隻雖霧靜響項頒頻願類顧餘飽騎驅驚鬆魯鴨鹽齡" +
  "譯測試內檔訊腦歡錶鬱聖鄰廟廠亂佔舊雖濱滬溫遞鄭灘歐羨熱燈爛犧盜縮聰臟藍蓋蘋虛蝦衝補襯訴詞譜貓賬賴贈趙軸輯轉這鍋鎖閱隱韓頓頸顆顛飄餓騙鬍鷹麵黴點齋";

/**
 * Kanji in their Japanese simplified forms (shinjitai) that are neither
 * simplified nor traditional Chinese (気, 駅, 売). Evidence for Japanese when a
 * text has no kana at all.
 */
const JAPANESE_ONLY = "気駅売読図円広歩戦鉄県関単対発変済渋歳様恵黒薬険験検両実楽毎転伝働込峠畑枠栃匂辻拝沢姫桜営労経";

/** Set of traditional-only characters. */
export const TRADITIONAL_CHARS: ReadonlySet<string> = new Set(Array.from(TRADITIONAL_ONLY));

/** Set of Japanese-only kanji. Characters also in the traditional set are excluded. */
export const JAPANESE_KANJI: ReadonlySet<string> = new Set(Array.from(JAPANESE_ONLY).filter((ch) => !TRADITIONAL_CHARS.has(ch)));
