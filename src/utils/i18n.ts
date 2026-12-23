import { NO_PUSH_OUT_LIMIT } from './gameRules';

export type Language = 'ja' | 'en';

interface Translations {
  title: string;
  localPlay: string;
  vsCpu: string;
  onlinePlay: string;
  tagline: string;
  selectDifficulty: string;
  easy: string;
  normal: string;
  hard: string;
  expert: string;
  back: string;
  reset: string;
  menu: string;
  pushOut: string;
  lineUp: string;
  you: string;
  cpu: string;
  black: string;
  white: string;
  blackWins: string;
  whiteWins: string;
  youWin: string;
  cpuWins: string;
  cpuThinking: string;
  move: string; // 進める先が1つのとき
  moves: string;
  tapPiece: string;
  room: string;
  waiting: string;
  roomId: string;
  shareId: string;
  createRoom: string;
  joinRoom: string;
  creating: string;
  joining: string;
  enterRoomId: string;
  invalidRoomId: string;
  opponentAway: string;
  reconnecting: string;
  roomLost: string;
  roomNotFound: string;
  connectionError: string;
  slowServer: string;
  yourTurn: string;
  opponentTurn: string;
  spectator: string;
  rematch: string;
  draw: string;
  noProgress: string;
  noMoves: string;
  resigned: string;
  leftMatch: string;
  timedOut: string;
  drawIn: string;
  noTargets: string;
  howtoplay: string;
  about: string;
  contact: string;
  privacy: string;
  resume: string;
  share: string;
  copyLink: string;
  copyId: string;
  copied: string;
  copyFailed: string;
  inviteText: string;
  roomStays: string;
  takeSeat: string;
  waitingHost: string;
  waitingAsSpectator: string;
  takenOver: string;
  roomFull: string;
  serverBusy: string;
  tooManyRooms: string;
  playerAway: string;
  opponentLeft: string;
  timeLeft: string;
  sending: string;
  moveFailed: string;
  actionFailed: string;
  resign: string;
  rematchWaiting: string;
  rematchOffered: string;
  rematchHint: string;
  keepPlaying: string;
  confirmLeaveMatch: string;
  leaveMatch: string;
  confirmResign: string;
  confirmMenu: string;
  confirmReset: string;
  confirmMode: string;
  switchMode: string;
}

const translations: Record<Language, Translations> = {
  ja: {
    title: 'Wrestle Chess',
    localPlay: 'ローカル対戦',
    vsCpu: 'CPU対戦',
    onlinePlay: 'オンライン対戦',
    tagline: '相手のコマを盤外に押し出せ！',
    selectDifficulty: '難易度を選択',
    easy: 'かんたん',
    normal: 'ふつう',
    hard: 'むずかしい',
    expert: 'エキスパート',
    back: '戻る',
    reset: 'リセット',
    menu: 'メニュー',
    pushOut: '押し出し',
    lineUp: '整列',
    you: 'あなた',
    cpu: 'CPU',
    black: '黒',
    white: '白',
    blackWins: '黒の勝利！',
    whiteWins: '白の勝利！',
    youWin: 'あなたの勝利！',
    cpuWins: 'CPUの勝利！',
    cpuThinking: 'CPU思考中...',
    move: '手',
    moves: '手',
    tapPiece: 'コマをタップ',
    room: 'ルーム',
    waiting: '対戦相手を待っています...',
    roomId: 'ルームID',
    shareId: 'このIDを友達に共有してください',
    createRoom: 'ルームを作成',
    joinRoom: 'ルームに参加',
    creating: '作成中...',
    joining: '参加中...',
    enterRoomId: 'ルームIDを入力',
    invalidRoomId: '無効なルームID（A-Z, 0-9のみ、最大6文字）',
    opponentAway: '相手の接続が切れています',
    reconnecting: '再接続しています...',
    roomLost: '部屋は閉じられました（相手の退室、時間切れ、またはサーバーの都合）',
    roomNotFound: 'ルームが見つかりません',
    connectionError: '接続できませんでした。時間をおいて試してください',
    slowServer: 'サーバーの準備に1分ほどかかることがあります',
    yourTurn: 'あなたの番です',
    opponentTurn: '相手の番です',
    spectator: '観戦',
    rematch: 'もう一度',
    draw: '引き分け',
    noProgress: `${NO_PUSH_OUT_LIMIT}手のあいだ押し出しがありませんでした`,
    noMoves: '次の人に動かせるコマがありません',
    resigned: 'が投了しました',
    leftMatch: 'が退室しました',
    timedOut: 'が時間切れになりました',
    drawIn: '引き分けまで あと',
    noTargets: '進める先がありません。列の先頭のコマを選んでください',
    howtoplay: '遊び方',
    about: 'このゲームについて',
    contact: 'お問い合わせ',
    privacy: 'プライバシーポリシー',
    resume: '対戦に戻る',
    share: '共有',
    copyLink: '招待リンクをコピー',
    copyId: 'IDをコピー',
    copied: 'コピーしました',
    copyFailed: 'コピーできませんでした。IDを伝えてください',
    inviteText: 'Wrestle Chess で対戦しよう。ルームID:',
    roomStays: 'ほかのアプリに切り替えても、10分間は部屋が残ります。「戻る」を押すと部屋は閉じます',
    takeSeat: '席に着いて対戦する',
    waitingHost: '部屋を作った人が戻るのを待っています...',
    waitingAsSpectator: '観戦者として入りました。対局が始まるのを待っています...',
    takenOver: '同じ対戦を別の画面で開いたため、この画面の接続を終わりました',
    roomFull: '観戦できる人数の上限に達しています',
    serverBusy: '混み合っていて部屋を作れません。時間をおいて試してください',
    tooManyRooms: '同じ回線から作れる部屋の数の上限に達しました。しばらく待ってからお試しください',
    playerAway: 'の接続が切れています',
    opponentLeft: '相手は退室しました',
    timeLeft: '残り',
    sending: '送信中...',
    moveFailed: '指した手を確認できませんでした。最新の盤面で確かめてください',
    actionFailed: '返事を確認できませんでした。もう一度押してください',
    resign: '投了',
    rematchWaiting: '相手の返事を待っています',
    rematchOffered: '相手が再戦を希望しています',
    rematchHint: '再戦では先手が入れ替わります',
    keepPlaying: '続ける',
    confirmLeaveMatch: '対局を抜けますか？ 抜けると負けになります。',
    leaveMatch: '抜ける',
    confirmResign: '投了しますか？ 相手の勝ちになります。',
    confirmMenu: 'メニューに戻りますか？ この対局は消えます。',
    confirmReset: '最初からやり直しますか？ この対局は消えます。',
    confirmMode: 'モードを切り替えますか？ この対局は消えます。',
    switchMode: '切り替える',
  },
  en: {
    title: 'Wrestle Chess',
    localPlay: 'Local Play',
    vsCpu: 'vs CPU',
    onlinePlay: 'Online Play',
    tagline: 'Push your opponent\'s pieces off the board!',
    selectDifficulty: 'Select Difficulty',
    easy: 'Easy',
    normal: 'Normal',
    hard: 'Hard',
    expert: 'Expert',
    back: 'Back',
    reset: 'Reset',
    menu: 'Menu',
    pushOut: 'Push Out',
    lineUp: 'Line Up',
    you: 'You',
    cpu: 'CPU',
    black: 'Black',
    white: 'White',
    blackWins: 'Black Wins!',
    whiteWins: 'White Wins!',
    youWin: 'You Win!',
    cpuWins: 'CPU Wins!',
    cpuThinking: 'CPU thinking...',
    move: 'move',
    moves: 'moves',
    tapPiece: 'Tap a piece',
    room: 'Room',
    waiting: 'Waiting for opponent...',
    roomId: 'Room ID',
    shareId: 'Share this ID with your friend',
    createRoom: 'Create Room',
    joinRoom: 'Join Room',
    creating: 'Creating...',
    joining: 'Joining...',
    enterRoomId: 'Enter Room ID',
    invalidRoomId: 'Invalid room ID (A-Z, 0-9 only, max 6 chars)',
    opponentAway: 'Opponent is disconnected',
    reconnecting: 'Reconnecting...',
    roomLost: 'The room was closed (a player left, time ran out, or the server closed it)',
    roomNotFound: 'Room not found',
    connectionError: 'Could not connect. Please try again later',
    slowServer: 'The server may take about a minute to start',
    yourTurn: 'Your turn',
    opponentTurn: "Opponent's turn",
    spectator: 'Spectating',
    rematch: 'Play again',
    draw: 'Draw',
    noProgress: `No piece was pushed off for ${NO_PUSH_OUT_LIMIT} moves`,
    noMoves: 'The next player has no piece to move',
    resigned: ' resigned',
    leftMatch: ' left the match',
    timedOut: ' ran out of time',
    drawIn: 'Moves until a draw:',
    noTargets: 'No move from here. Select the front piece of the line',
    howtoplay: 'How to Play',
    about: 'About',
    contact: 'Contact',
    privacy: 'Privacy Policy',
    resume: 'Return to match',
    share: 'Share',
    copyLink: 'Copy invite link',
    copyId: 'Copy ID',
    copied: 'Copied',
    copyFailed: 'Could not copy. Please tell your friend the ID',
    inviteText: 'Play Wrestle Chess with me. Room ID:',
    roomStays: 'The room stays open for 10 minutes if you switch apps. "Back" closes it',
    takeSeat: 'Take the seat and play',
    waitingHost: 'Waiting for the host to return...',
    waitingAsSpectator: 'You joined as a spectator. Waiting for the match to start...',
    takenOver: 'This match was opened on another screen, so this one was disconnected',
    roomFull: 'This room has no space for more spectators',
    serverBusy: 'The server is busy. Please try again later',
    tooManyRooms: 'Too many rooms are open from your network. Please try again later',
    playerAway: ' is disconnected',
    opponentLeft: 'Your opponent has left',
    timeLeft: 'Time left',
    sending: 'Sending...',
    moveFailed: 'Your move could not be confirmed. Please check the latest board',
    actionFailed: 'No response was received. Please try again',
    resign: 'Resign',
    rematchWaiting: 'Waiting for your opponent',
    rematchOffered: 'Your opponent wants a rematch',
    rematchHint: 'The other player goes first in a rematch',
    keepPlaying: 'Keep playing',
    confirmLeaveMatch: 'Leave the match? You will lose.',
    leaveMatch: 'Leave',
    confirmResign: 'Resign? Your opponent will win.',
    confirmMenu: 'Return to the menu? This game will be lost.',
    confirmReset: 'Start over? This game will be lost.',
    confirmMode: 'Switch the mode? This game will be lost.',
    switchMode: 'Switch',
  },
};

export function getTranslations(lang: Language): Translations {
  return translations[lang];
}

export function detectLanguage(): Language {
  const browserLang = navigator.language.toLowerCase();
  return browserLang.startsWith('ja') ? 'ja' : 'en';
}
