export const games = [
  {
    id: '6nimmt',
    name: '젝스님트 DELUXE',
    title: '젝스님트',
    edition: 'DELUXE',
    category: '전략 카드',
    players: '1–6인',
    duration: '약 15분',
    description: '숫자 카드를 동시에 공개하고 작은 수부터 줄에 놓으세요. 여섯 번째 카드를 놓는 사람이 그 줄의 벌점을 가져갑니다.',
    path: './games/6nimmt/',
    tutorial: './games/6nimmt/tutorial.html',
    thumbnail: './assets/6nimmt-cover.webp',
    modes: ['싱글', '로컬', '온라인'],
  },
];

export const getGame = id => games.find(game => game.id === id);
