import type { IconName } from "@/components/Icon";
import type { Locale } from "@/lib/localeDetect";

/**
 * 「できるようになったこと」のお知らせ(オーナー指示 2026-12-26)。
 * 機能が増える・変わる版を出すときは、必ずここに1件足す。1人1回だけ、公開から1か月だけ出る。
 * 期限の過ぎたものは、次に足すときに消してよい。ただし番号は使い回さない(見た・見ていないを番号で覚えている)。
 */

/** [日本語, 英語, 韓国語, 簡体字, 繁体字, ポルトガル語, スペイン語] */
type Text = [string, string, string, string, string, string, string];
const ORDER: Locale[] = ["ja", "en", "ko", "zh", "zh-Hant", "pt-BR", "es"];
export const noticeText = (t: Text, locale: Locale) => t[ORDER.indexOf(locale)]!;

export type Notice = { id: number; /** 公開日(日本時間)。 */ from: string; items: { icon: IconName; title: Text; body: Text }[] };

export const NOTICE_TITLE: Text = [
  "こんなことが\nできるようになったよ！",
  "Here's what's new!",
  "이런 걸\n할 수 있게 됐어요!",
  "新功能来啦！",
  "新功能來啦！",
  "Veja o que\nhá de novo!",
  "¡Mira todo\nlo nuevo!",
];
export const NOTICE_BUTTON: Text = ["続ける", "Continue", "계속", "继续", "繼續", "Continuar", "Continuar"];

export const NOTICES: Notice[] = [
  {
    id: 1,
    from: "2026-12-26",
    items: [
      {
        icon: "refresh",
        title: ["大悪手を解き直す", "Replay your blunders", "대악수 다시 풀기", "重做严重失误", "重做嚴重失誤", "Refaça seus erros graves", "Repite tus errores graves"],
        body: [
          "自分が打った大悪手の場面から、もう一度打てる。",
          "Go back to the spot where you blundered and play it again.",
          "대악수를 둔 장면부터 다시 플레이할 수 있어요.",
          "回到出现严重失误的那一刻，重新打一次。",
          "回到出現嚴重失誤的那一刻，重新打一次。",
          "Volte ao momento do erro grave e jogue de novo.",
          "Vuelve al momento del error grave y juégalo otra vez.",
        ],
      },
      {
        icon: "star",
        title: ["星でハンドを保存", "Save hands with a star", "별로 핸드 저장", "用星标收藏手牌", "用星號收藏手牌", "Salve mãos com a estrela", "Guarda manos con la estrella"],
        body: [
          "対局中・棋譜解析・特訓で星を押すと、後から練習できる。",
          "Tap the star while playing, reviewing or training, then practice it later.",
          "대국·분석·훈련 중에 별을 누르면 나중에 연습할 수 있어요.",
          "在对局、复盘或特训中点星标，之后可以再练习。",
          "在對局、復盤或特訓中點星號，之後可以再練習。",
          "Toque na estrela ao jogar, revisar ou treinar e pratique depois.",
          "Toca la estrella al jugar, revisar o entrenar y practícala después.",
        ],
      },
      {
        icon: "eye",
        title: ["フレンドのプレイを見る", "Watch friends play", "친구 플레이 보기", "观看好友对局", "觀看好友對局", "Assista aos amigos", "Mira jugar a tus amigos"],
        body: [
          "対局・特訓・解き直しを、その場で一緒に見られる。",
          "Follow their games, training and replays live.",
          "대국·훈련·다시 풀기를 실시간으로 함께 볼 수 있어요.",
          "实时观看好友的对局、特训和重做。",
          "即時觀看好友的對局、特訓和重做。",
          "Acompanhe partidas, treinos e repetições ao vivo.",
          "Sigue en directo sus partidas, entrenamientos y repeticiones.",
        ],
      },
      {
        icon: "chat",
        title: ["フレンドとDM", "Message your friends", "친구와 DM", "与好友私信", "與好友私訊", "Converse com os amigos", "Escribe a tus amigos"],
        body: [
          "ホームからも、特訓や解き直しの途中でも送れる。",
          "Send messages from Home, or in the middle of training.",
          "홈에서도, 훈련이나 다시 풀기 중에도 보낼 수 있어요.",
          "在主页、特训或重做过程中都能发送。",
          "在首頁、特訓或重做過程中都能傳送。",
          "Envie mensagens pela tela inicial ou durante o treino.",
          "Envía mensajes desde el inicio o en pleno entrenamiento.",
        ],
      },
    ],
  },
  {
    id: 2,
    from: "2026-12-27",
    items: [
      {
        icon: "refresh",
        title: ["棋譜解析がすぐ開く", "Reviews open right away", "분석이 바로 열려요", "复盘立即打开", "復盤立即打開", "Análises abrem na hora", "Los análisis se abren al instante"],
        body: [
          "ハンドを押すと、そのハンドの解析がすぐ見られる。",
          "Tap a hand and its review shows up immediately.",
          "핸드를 누르면 그 핸드의 분석이 바로 나와요.",
          "点一下手牌，马上就能看到它的分析。",
          "點一下手牌，馬上就能看到它的分析。",
          "Toque em uma mão e veja a análise dela na hora.",
          "Toca una mano y verás su análisis de inmediato.",
        ],
      },
      {
        icon: "play",
        title: ["全ハンドを早送り", "Every hand, fast-forwarded", "모든 핸드 빨리 감기", "快进播放所有手牌", "快轉播放所有手牌", "Todas as mãos em avanço rápido", "Todas las manos a cámara rápida"],
        body: [
          "大会の解析を待つ間、打ったハンドが次々に流れる。",
          "Your hands play back quickly while the tournament is analyzed.",
          "대회를 분석하는 동안 플레이한 핸드가 차례로 지나가요.",
          "等待赛事分析时，你打过的手牌会快速播放。",
          "等待賽事分析時，你打過的手牌會快速播放。",
          "Suas mãos passam rapidamente enquanto o torneio é analisado.",
          "Tus manos pasan rápido mientras se analiza el torneo.",
        ],
      },
    ],
  },
  {
    id: 3,
    from: "2026-12-27",
    items: [
      {
        icon: "cards",
        title: ["ホームからすぐ特訓", "Train from Home", "홈에서 바로 특훈", "主页直接特训", "首頁直接特訓", "Treine direto do início", "Entrena desde el inicio"],
        body: [
          "ホームの「Preflop Training」から、設定してすぐ始められる。",
          "Tap Preflop Training on Home, pick your settings and start.",
          "홈의 Preflop Training에서 설정하고 바로 시작할 수 있어요.",
          "在主页点 Preflop Training，设置后马上开始。",
          "在首頁點 Preflop Training，設定後馬上開始。",
          "Toque em Preflop Training no início, ajuste e comece.",
          "Toca Preflop Training en el inicio, ajusta y empieza.",
        ],
      },
      {
        icon: "history",
        title: ["履歴から復習", "Review from History", "기록에서 복습", "从历史复盘", "從紀錄復盤", "Revise pelo histórico", "Repasa desde el historial"],
        body: [
          "履歴の「タップで復習」を押すと、棋譜解析が開く。",
          "Tap to review in History opens the hand analysis.",
          "기록의 ‘탭해서 복습’을 누르면 기보 분석이 열려요.",
          "点历史里的“点按复盘”，就会打开牌谱分析。",
          "點紀錄裡的「點按復盤」，就會打開牌譜分析。",
          "Toque em “Toque e revise” no histórico para abrir a análise.",
          "Pulsa “Toca y repasa” en el historial para abrir el análisis.",
        ],
      },
    ],
  },
  {
    id: 4,
    from: "2026-12-27",
    items: [
      {
        icon: "flag",
        title: ["解説の間違いを報告", "Report a wrong comment", "해설 오류 신고", "报告解说错误", "回報解說錯誤", "Reporte erros na análise", "Avisa de errores del análisis"],
        body: [
          "棋譜解析の「報告する」から、おかしい所をすぐ送れる。",
          "Tap “報告する” in a review to tell us what looks wrong.",
          "분석 화면의 ‘報告する’로 이상한 곳을 바로 보낼 수 있어요.",
          "在复盘中点“報告する”，马上告诉我们哪里不对。",
          "在復盤中點「報告する」，馬上告訴我們哪裡不對。",
          "Na análise, toque em “報告する” e conte o que está errado.",
          "En el análisis, toca “報告する” y cuéntanos qué falla.",
        ],
      },
    ],
  },
  {
    id: 5,
    from: "2026-12-27",
    items: [
      {
        icon: "star",
        title: ["絶妙手「!!」が新しく", "A new meaning for “!!”", "‘!!’가 새로워졌어요", "“!!”焕然一新", "「!!」煥然一新", "O “!!” mudou", "El “!!” ha cambiado"],
        body: [
          "相手の癖を突いた手に付くように。相手がどれだけずれているかも数字で分かる。",
          "It now marks plays that exploit an opponent's habits, and shows how far off they are.",
          "상대의 버릇을 노린 플레이에 붙고, 얼마나 벗어났는지도 숫자로 보여 줘요.",
          "现在用于针对对手习惯的打法，并用数字显示对手偏离了多少。",
          "現在用於針對對手習慣的打法，並用數字顯示對手偏離了多少。",
          "Agora marca jogadas que exploram hábitos do rival e mostra o tamanho do desvio.",
          "Ahora marca jugadas que explotan hábitos del rival y muestra cuánto se desvía.",
        ],
      },
    ],
  },
  {
    id: 6,
    from: "2026-12-28",
    items: [
      {
        icon: "layers",
        title: ["プリフロップの全場面にレンジ", "Ranges for every preflop spot", "모든 프리플랍 상황에 레인지", "翻前所有场景都有范围", "翻前所有場景都有範圍", "Ranges em todo spot pré-flop", "Rangos en todo spot preflop"],
        body: [
          "リンプやコールが入った場面、オールインの場面でも、自分と相手のレンジを見られる。",
          "Limped pots, callers, all-ins: a review now always shows your range and your opponents'.",
          "림프, 콜, 올인이 나온 상황에서도 나와 상대의 레인지를 볼 수 있어요.",
          "有人平跟、跟注或全下时，也能看到自己和对手的范围。",
          "有人平跟、跟注或全下時，也能看到自己和對手的範圍。",
          "Com limps, calls ou all-ins, a análise sempre mostra o seu range e o dos rivais.",
          "Con limps, calls o all-ins, el análisis siempre muestra tu rango y el del rival.",
        ],
      },
    ],
  },
  {
    id: 7,
    from: "2026-12-28",
    items: [
      {
        icon: "eye",
        title: ["フレンドの特訓を自分のペースで", "Watch drills at your own pace", "친구의 훈련을 내 속도로", "按自己的节奏看好友训练", "按自己的節奏看好友訓練", "Veja treinos no seu ritmo", "Mira entrenos a tu ritmo"],
        body: [
          "フレンドが先へ進んでも、見ている判定とレンジは閉じない。「次へ」で順番に、「最新へ」でいまの画面に追いつける。",
          "When your friend moves on, the verdict and ranges you're viewing stay open. Step through in order, or jump to the latest.",
          "친구가 먼저 넘어가도 보고 있는 판정과 레인지는 닫히지 않아요. 차례로 보거나 최신 화면으로 갈 수 있어요.",
          "好友继续前进时，你正在看的判定和范围不会关闭。可以依次查看，也可以跳到最新画面。",
          "好友繼續前進時，你正在看的判定和範圍不會關閉。可以依序查看，也可以跳到最新畫面。",
          "Quando seu amigo avança, a avaliação e os ranges que você está vendo continuam abertos. Siga na ordem ou pule para o mais recente.",
          "Si tu amigo avanza, la evaluación y los rangos que estás viendo siguen abiertos. Avanza en orden o salta a lo más reciente.",
        ],
      },
    ],
  },
  {
    id: 8,
    from: "2026-12-28",
    items: [
      {
        icon: "bar-chart",
        title: ["トーナメントのEVロス", "EV loss per tournament", "토너먼트별 EV 손실", "每场锦标赛的EV损失", "每場錦標賽的EV損失", "Perda de EV por torneio", "Pérdida de EV por torneo"],
        body: [
          "履歴のトーナメントに、全体で何BB失ったかを表示。緑ほど良く、赤ほど失っている。フロップ以降は目安の数字。",
          "Your tournament history now shows how many BB you lost overall. Greener is better, redder is worse. Postflop figures are estimates.",
          "토너먼트 기록에 전체로 몇 BB를 잃었는지 표시돼요. 초록일수록 좋고 빨강일수록 손실이 커요. 플랍 이후는 추정치예요.",
          "锦标赛记录会显示整场损失了多少BB。越绿越好，越红损失越多。翻后为估算值。",
          "錦標賽紀錄會顯示整場損失了多少BB。越綠越好，越紅損失越多。翻後為估算值。",
          "O histórico mostra quantos BB você perdeu em cada torneio. Mais verde é melhor, mais vermelho é pior. No pós-flop é uma estimativa.",
          "El historial muestra cuántos BB perdiste en cada torneo. Más verde es mejor, más rojo es peor. En el postflop es una estimación.",
        ],
      },
    ],
  },
  {
    id: 9,
    from: "2026-12-28",
    items: [
      {
        icon: "filter",
        title: ["ハンドの絞り込みと並べ替え", "Filter and sort your hands", "핸드 필터와 정렬", "手牌筛选与排序", "手牌篩選與排序", "Filtre e ordene suas mãos", "Filtra y ordena tus manos"],
        body: [
          "履歴のハンドを、バッジ・ポジション・勝ち負けで絞り込み、EVロスやポットの大きい順に並べ替えできる。",
          "Filter your hand history by badge, position or result, and sort it by EV loss or pot size.",
          "핸드 기록을 배지, 포지션, 승패로 걸러 보고 EV 손실이나 팟 크기순으로 정렬할 수 있어요.",
          "手牌记录可按徽章、位置、输赢筛选，并按EV损失或底池大小排序。",
          "手牌紀錄可依徽章、位置、輸贏篩選，並依EV損失或底池大小排序。",
          "Filtre o histórico por selo, posição ou resultado e ordene por perda de EV ou tamanho do pote.",
          "Filtra el historial por insignia, posición o resultado y ordénalo por pérdida de EV o tamaño del bote.",
        ],
      },
    ],
  },
  {
    id: 10,
    from: "2026-12-29",
    items: [
      {
        icon: "dots",
        title: ["対局中のメニューがひとつに", "One menu while you play", "대국 중 메뉴를 하나로", "对局菜单合而为一", "對局選單合而為一", "Um só menu durante o jogo", "Un solo menú al jugar"],
        body: [
          "右上の「…」から、設定とリタイアの両方を開ける。左上にはブラインドと平均スタックがまとまって出る。",
          "Open settings or retire from the … button at the top right. Blinds and the average stack are now together at the top left.",
          "오른쪽 위 … 버튼에서 설정과 기권을 모두 열 수 있어요. 왼쪽 위에는 블라인드와 평균 스택이 함께 표시돼요.",
          "点击右上角的 … 即可打开设置或退赛。左上角会一起显示盲注和平均筹码。",
          "點擊右上角的 … 即可開啟設定或退賽。左上角會一起顯示盲注和平均籌碼。",
          "Abra os ajustes ou desista pelo botão … no canto superior direito. Blinds e stack médio ficam juntos no canto superior esquerdo.",
          "Abre los ajustes o retírate desde el botón … arriba a la derecha. Las ciegas y el stack medio están juntos arriba a la izquierda.",
        ],
      },
    ],
  },
  {
    id: 11,
    from: "2026-12-29",
    items: [
      {
        icon: "share",
        title: ["ハンド履歴を書き出せる", "Export your hand history", "핸드 기록 내보내기", "可导出手牌记录", "可匯出手牌紀錄", "Exporte seu histórico de mãos", "Exporta tu historial de manos"],
        body: [
          "履歴のハンドから、全部か選んだものだけを、PokerStars 形式のテキストで保存できる。",
          "From your hand history, save every hand or just the ones you pick as PokerStars-format text.",
          "핸드 기록에서 전체 또는 선택한 핸드를 PokerStars 형식 텍스트로 저장할 수 있어요.",
          "可从手牌记录中将全部或选定的手牌保存为 PokerStars 格式文本。",
          "可從手牌紀錄中將全部或選定的手牌儲存為 PokerStars 格式文字檔。",
          "No histórico, salve todas as mãos ou só as escolhidas em texto no formato PokerStars.",
          "Desde el historial, guarda todas las manos o solo las elegidas como texto en formato PokerStars.",
        ],
      },
    ],
  },
  {
    id: 12,
    from: "2026-12-29",
    items: [
      {
        icon: "bar-chart",
        title: ["棋譜解析の待ち時間が変わった", "A new way into hand review", "핸드 분석 대기 화면 개선", "牌谱分析等待画面更新", "牌譜分析等待畫面更新", "Nova abertura da análise", "Nueva entrada al análisis"],
        body: [
          "全ハンドが流れるあいだにスタックの線が引かれ、そのまま GTOスコアと正確度のまとめに変わる。",
          "Your hands run by as your stack graph draws itself, then turn straight into your GTO score and accuracy.",
          "모든 핸드가 빠르게 지나가며 스택 그래프가 그려지고, 그대로 GTO 점수와 정확도 요약으로 이어져요.",
          "所有手牌快速掠过，同时绘制筹码曲线，随后直接变为 GTO 分数与准确度总结。",
          "所有手牌快速掠過，同時繪製籌碼曲線，隨後直接變為 GTO 分數與準確度總結。",
          "Suas mãos passam rápido enquanto o gráfico do stack é desenhado e viram o resumo com pontuação GTO e precisão.",
          "Tus manos pasan rápido mientras se dibuja la gráfica del stack y se convierten en el resumen con puntuación GTO y precisión.",
        ],
      },
    ],
  },
];

/** 公開から1か月たったら出さない。 */
export function noticeEnds(n: Notice): number {
  const [y, m, d] = n.from.split("-").map(Number) as [number, number, number];
  // 月末に公開したもの(1/31 など)が、翌々月まで延びないようにする。
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(d, last)) - 9 * 3600_000;
}

/** まだ見ていない、期限内のお知らせ(古い順)。公開の後に始めた人には、最初からある機能なので出さない。 */
export function unseenNotices(seen: number, joinedAt: string, now: number, list: Notice[] = NOTICES): Notice[] {
  const joined = Date.parse(joinedAt);
  return list
    .filter((n) => {
      const start = Date.parse(`${n.from}T00:00:00+09:00`);
      return n.id > seen && joined < start && start <= now && now < noticeEnds(n);
    })
    .sort((a, b) => a.id - b.id);
}
