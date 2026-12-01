export const ITEMS = Object.freeze({
  mind:{name:'독심술',icon:'👁',target:'seat',description:'상대 손패에서 무작위 카드 두 장을 나만 봅니다.'},
  foresight:{name:'예지력',icon:'🔮',target:'seat',description:'상대가 확정한 카드를 나만 봅니다. 변심으로 바뀔 수 있습니다.'},
  blackout:{name:'암막',icon:'🌑',description:'다음 턴 시작 3초 뒤 다른 참가자의 보드를 가립니다.'},
  steal:{name:'시간 강탈',icon:'⌛',target:'seat',timed:true,description:'상대의 다음 카드 선택 시간을 3초 줄입니다. 최소 3초는 보장합니다.'},
  shield:{name:'방패',icon:'🛡',description:'이번 턴 카드 배치 벌점을 최대 3점 줄입니다.'},
  change:{name:'변심',icon:'🔄',target:'card',description:'공개 전에 확정한 자기 카드를 한 번 바꿉니다.'},
  swap:{name:'손패 교환',icon:'🔀',target:'seat-card',description:'내 카드와 상대의 미제출 카드 한 장을 교환합니다.'},
  trap:{name:'함정',icon:'🪤',target:'row',description:'이번 턴 지정한 줄을 처음 가져가는 참가자에게 2점을 더합니다.'},
  seal:{name:'봉인',icon:'🔒',target:'seat',description:'상대가 다음 턴에 아이템을 사용할 수 없습니다.'},
  gamble:{name:'도박',icon:'🎲',description:'기본 벌점을 받으면 +2점, 받지 않으면 −2점입니다.'},
});

export function itemPool(requested,timed) {
  if (!Array.isArray(requested) || requested.some(key=>!Object.hasOwn(ITEMS,key)) || new Set(requested).size!==requested.length) {
    throw new Error('아이템 목록을 확인하세요.');
  }
  const pool=requested.filter(key=>timed || !ITEMS[key].timed);
  if (requested.length && pool.length<2) throw new Error('이 모드에서 사용할 수 있는 아이템을 두 종류 이상 선택하세요.');
  return pool;
}
