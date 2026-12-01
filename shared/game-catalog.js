export const games = [
  {
    id: '6nimmt',
    status: 'released',
    name: '젝스님트 DELUXE',
    title: '젝스님트',
    edition: 'DELUXE',
    category: '전략 카드',
    players: '1–6인',
    seatLimits: {
      single: { humans:[1,1], total:[6,6] },
      local: { humans:[2,2], total:[6,6] },
      online: { humans:[1,6], total:[2,6] },
    },
    duration: '약 15분',
    description: '숫자 카드를 동시에 공개하고 작은 수부터 줄에 놓으세요. 여섯 번째 카드를 놓는 사람이 그 줄의 벌점을 가져갑니다.',
    path: './games/6nimmt/',
    tutorial: './games/6nimmt/tutorial.html',
    thumbnail: './assets/6nimmt-cover.webp',
    modes: { single: true, local: true, online: true },
    npc: true,
    loadLobby: () => import('../games/6nimmt/lobby-options.js'),
    loadMock: () => import('../games/6nimmt/mock-room.js'),
  },
  {
    id:'the-game',
    status:'testing',
    name:'연결선 DELUXE',
    title:'연결선',
    edition:'DELUXE',
    category:'협력 카드',
    players:'1–5인',
    seatLimits:{ single:{humans:[1,1],total:[1,5]},local:{humans:[2,5],total:[2,5]},online:{humans:[1,5],total:[2,5]} },
    duration:'약 20분',
    description:'세 줄에 숫자를 연결하고 충전을 나누며 팀의 72장을 모두 소진하세요.',
    path:'./games/the-game/',
    tutorial:'./games/the-game/?tutorial=1',
    thumbnail:'./games/the-game/cover.svg',
    modes:{single:true,local:true,online:false},
    npc:true,
    testingOnline:true,
    loadLobby:() => import('../games/the-game/lobby-options.js'),
    loadMock:() => import('../games/the-game/mock-room.js'),
  },
];

export const getGame = id => games.find(game => game.id === id);

export function gamesFor(mode) {
  return games.filter(game => game.status === 'released' && (
    mode === undefined || (mode === 'mock' ? game.loadMock : game.modes[mode])
  ));
}
