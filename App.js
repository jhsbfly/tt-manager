// Part 1. 임포트 및 Firebase 초기 설정 - 주요 내용: React Native / Expo 핵심 모듈 임포트, 웹/모바일 공용 알림 헬퍼(showNotice), 최고 관리자 이메일(SUPER_ADMIN_EMAIL) 상수, 최고 관리자 로그인 세션을 유지한 채 새 운영자 계정을 생성하기 위한 보조 Firebase 인스턴스(secondaryAuth).

import React, { useState, useEffect, useMemo, useCallback, useRef, createContext, useContext } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  FlatList,
  Modal,
  Alert,
  Share,
  Platform,
  Keyboard,
  KeyboardAvoidingView,
  AppState
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import * as MediaLibrary from 'expo-media-library';
import { auth, db } from './firebaseConfig';
import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from 'firebase/auth';
import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  getDocs,
  getDocFromServer,
  getDocsFromServer,
  enableNetwork,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from 'firebase/firestore';

// ⭐️ 최고 관리자 이메일 설정 (해당 이메일로 로그인 시 대회 생성/삭제 및 운영자 권한 관리 가능)
const SUPER_ADMIN_EMAIL = 'jhsbfly@naver.com';

// 웹(window.alert) 및 모바일(Alert.alert) 모두에서 확실히 표시되는 공용 알림 헬퍼
function showNotice(title, message) {
  const fullText = message ? `${title}\n\n${message}` : String(title || '');
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
      window.alert(fullText);
    }
  } else {
    Alert.alert(title, message);
  }
}

// 최고 관리자가 로그인 상태를 유지한 채 새 운영자 계정을 발급할 수 있도록 보조 Auth 인스턴스 구성
const secondaryApp =
  getApps().find((a) => a.name === 'SecondaryAdminCreator') ||
  initializeApp(auth.app.options, 'SecondaryAdminCreator');
const secondaryAuth = getAuth(secondaryApp);

// Part 1. 임포트 및 Firebase 초기 설정 끝부분







// Part 2. 공통 유틸리티 및 순위·대진 알고리즘
// 주요 내용: 선수 정렬 및 이름 정규화(sortPlayers, normalizeName, extractNumber)  선수별 고유 색상 해시(PLAYER_COLORS, getColorForPlayer)  리그전 승패·득점·득실차·승자승·수동 동률 순위 계산 엔진(calculateStandingsData) 표준 토너먼트 시드 배치 순서 생성기(getStandardBracketOrder) Firestore 중첩 배열 안전 직렬화(serializeRoundsForFirestore, deserializeRoundsFromFirestore)

const DEFAULT_CLUB_KEY = '__DEFAULT_CLUB__';

function getDisplayClubName(clubKey, t) {
  if (!clubKey || clubKey === DEFAULT_CLUB_KEY) return t('defaultClub');
  return clubKey;
}

function normalizeName(item) {
  const raw = typeof item === 'string' ? item : item?.name || '';
  return raw.replace(/\s+/g, '').toLowerCase();
}

function extractNumber(str) {
  if (!str) return 9999;
  const match = String(str).match(/\d+/);
  return match ? parseInt(match[0], 10) : 9999;
}

function sortPlayers(list) {
  if (!Array.isArray(list)) return [];
  return [...list].sort((a, b) => {
    const nameA = typeof a === 'string' ? a : a?.name || '';
    const nameB = typeof b === 'string' ? b : b?.name || '';
    const numA = extractNumber(nameA);
    const numB = extractNumber(nameB);
    if (numA !== numB) return numA - numB;
    return nameA.localeCompare(nameB, 'ko');
  });
}

function shuffleArray(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getMatchKey(p1, p2) {
  return [p1, p2].sort().join('__VS__');
}

// Firestore는 배열 내부 중첩 배열(Array<Array>)을 지원하지 않으므로 맵 객체({ "0": [...], "1": [...] })로 안전하게 변환
function serializeRoundsForFirestore(rounds) {
  if (!Array.isArray(rounds) || rounds.length === 0) return {};
  const map = {};
  rounds.forEach((roundArr, idx) => {
    map[String(idx)] = Array.isArray(roundArr) ? roundArr : [];
  });
  return map;
}

function deserializeRoundsFromFirestore(roundsField, roundsMapField) {
  if (Array.isArray(roundsField) && roundsField.length > 0) {
    return roundsField;
  }
  if (roundsMapField && typeof roundsMapField === 'object' && !Array.isArray(roundsMapField)) {
    const keys = Object.keys(roundsMapField)
      .filter((k) => /^\d+$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    if (keys.length > 0) {
      return keys.map((k) => (Array.isArray(roundsMapField[k]) ? roundsMapField[k] : []));
    }
  }
  if (typeof roundsField === 'string' && roundsField.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(roundsField);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {}
  }
  return [];
}

function serializeTourneySessionsForFirestore(sessions) {
  if (!Array.isArray(sessions)) return [];
  return sessions.map((s) => {
    const roundsArr = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
    const { rounds, ...rest } = s;
    return {
      ...rest,
      roundsMap: serializeRoundsForFirestore(roundsArr),
      isCreated: Boolean(roundsArr.length > 0),
      isActive: roundsArr.length > 0 ? true : Boolean(s.isActive)
    };
  });
}

function deserializeTourneySessionsFromFirestore(rawSessions) {
  if (!Array.isArray(rawSessions)) return [];
  return rawSessions.map((s) => {
    const roundsArr = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
    return {
      ...s,
      rounds: roundsArr,
      isActive: roundsArr.length > 0 ? true : Boolean(s.isActive)
    };
  });
}

const PLAYER_COLORS = [
  '#1A73E8', '#D93025', '#188038', '#E37400', '#8E24AA',
  '#00838F', '#C2185B', '#3949AB', '#558B2F', '#6D4C41',
  '#0277BD', '#AD1457', '#2E7D32', '#EF6C00', '#5E35B1'
];

function getColorForPlayer(name, isColorMode) {
  if (!isColorMode || !name) return '#333';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length];
}

function calculateStandingsData(players, matches, rankingSystem, matchMap, tieBreakers = {}) {
  if (!Array.isArray(players) || players.length === 0) return [];

  const stats = {};
  players.forEach((p) => {
    stats[p] = { name: p, win: 0, lose: 0, scoreSum: 0, scoreAgainst: 0, diff: 0 };
  });

  (matches || []).forEach((m) => {
    if (!m.completed && m.s1 === '' && m.s2 === '') return;
    if (!stats[m.p1] || !stats[m.p2]) return;
    const s1 = parseInt(m.s1 || '0', 10);
    const s2 = parseInt(m.s2 || '0', 10);
    stats[m.p1].scoreSum += s1;
    stats[m.p1].scoreAgainst += s2;
    stats[m.p2].scoreSum += s2;
    stats[m.p2].scoreAgainst += s1;

    if (s1 > s2) {
      stats[m.p1].win += 1;
      stats[m.p2].lose += 1;
    } else if (s2 > s1) {
      stats[m.p2].win += 1;
      stats[m.p1].lose += 1;
    }
  });

  Object.values(stats).forEach((s) => {
    s.diff = s.scoreSum - s.scoreAgainst;
  });

  const sorted = Object.values(stats).sort((a, b) => {
    if (rankingSystem === 'wins') {
      if (b.win !== a.win) return b.win - a.win;
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
    } else {
      if (b.scoreSum !== a.scoreSum) return b.scoreSum - a.scoreSum;
      if (b.win !== a.win) return b.win - a.win;
    }
    if (b.diff !== a.diff) return b.diff - a.diff;

    const tbA = tieBreakers[a.name] > 0 ? tieBreakers[a.name] : 9999;
    const tbB = tieBreakers[b.name] > 0 ? tieBreakers[b.name] : 9999;
    if (tbA !== tbB) return tbA - tbB;

    const h2h = matchMap?.[getMatchKey(a.name, b.name)];
    if (h2h && (h2h.completed || h2h.s1 !== '' || h2h.s2 !== '')) {
      const hs1 = parseInt(h2h.s1 || '0', 10);
      const hs2 = parseInt(h2h.s2 || '0', 10);
      if (hs1 !== hs2) {
        const winner = hs1 > hs2 ? h2h.p1 : h2h.p2;
        if (winner === a.name) return -1;
        if (winner === b.name) return 1;
      }
    }

    return a.name.localeCompare(b.name, 'ko');
  });

  return sorted.map((item, idx) => {
    let rank = idx + 1;
    if (idx > 0) {
      const prev = sorted[idx - 1];
      const sameMain =
        prev.win === item.win &&
        prev.lose === item.lose &&
        prev.scoreSum === item.scoreSum &&
        prev.diff === item.diff;
      const tbPrev = tieBreakers[prev.name] > 0 ? tieBreakers[prev.name] : 9999;
      const tbCurr = tieBreakers[item.name] > 0 ? tieBreakers[item.name] : 9999;
      let hasH2HWinner = false;
      const h2h = matchMap?.[getMatchKey(prev.name, item.name)];
      if (h2h && (h2h.completed || h2h.s1 !== '' || h2h.s2 !== '')) {
        const hs1 = parseInt(h2h.s1 || '0', 10);
        const hs2 = parseInt(h2h.s2 || '0', 10);
        if (hs1 !== hs2) hasH2HWinner = true;
      }
      if (sameMain && tbPrev === tbCurr && !hasH2HWinner) {
        rank = prev._assignedRank;
      }
    }
    item._assignedRank = rank;
    return {
      ...item,
      rank,
      internalRank: idx + 1
    };
  });
}

function getStandardBracketOrder(size) {
  let order = [1, 2];
  let currentSize = 2;
  while (currentSize < size) {
    let nextSize = currentSize * 2;
    let nextOrder = [];
    for (let i = 0; i < order.length; i++) {
      nextOrder.push(order[i]);
      nextOrder.push(nextSize + 1 - order[i]);
    }
    order = nextOrder;
    currentSize = nextSize;
  }
  return order;
}

// Part 2. 공통 유틸리티 및 순위·대진 알고리즘 끝까지






// Part 3. 다국어(한/영) 사전 및 전역 Context
// 주요 내용: 한국어(ko) 및 영어(en) UI 텍스트 사전과 앱 전역 상태 공유용 Context 객체(TranslationContext, AuthContext, TournamentContext).


const translations = {
  ko: {
    appName: '탁구 대회 실시간 운영 관리',
    langSwitch: 'English',
    superAdminBanner: '👑 최고 관리자 모드 (전체 대회 개설 · 권한 관리 · 운영 가능)',
    adminBanner: '🛡️ 대회 운영자 모드 (선수 DB · 조 편성 · 점수/대진 관리 가능)',
    scorerBanner: '✍️ 경기 진행자 모드 (리그 점수 및 토너먼트 승자 입력 전용)',
    spectatorBanner: '👀 일반 관전자 모드 (실시간 현황판 및 대진표 조회 전용)',
    playerDbBtn: '👥 선수 관리 DB (전체 공용)',
    leagueBtn: '🔄 리그전 (조별 예선)',
    leagueScoreBtn: '🔄 리그전 (점수 입력·수정)',
    leagueSpectateBtn: '🔄 리그전 현황판 (실시간 관전)',
    tournamentBtn: '🏆 토너먼트 (본선 대진)',
    tournamentScoreBtn: '🏆 토너먼트 (승자 입력·수정)',
    tournamentSpectateBtn: '🏆 토너먼트 대진표 (실시간 관전)',
    manualBtn: '📖 앱 사용 설명서',
    backToMain: '← 메인',
    backToTournaments: '◀ 대회 목록',
    manualTitle: '앱 사용 설명서',
    playerManagerTitle: '선수 관리 DB (전체 공용)',
    addClubBtn: '+ 클럽',
    export: '내보내기',
    all: '전체',
    defaultClub: '기본클럽',
    addingToClubHint: '현재 [{club}] 탭에 선수를 추가합니다. (모든 대회에 공통 적용)',
    nameInputPlaceholder: '선수 이름 (예: 1홍길동)',
    add: '추가',
    edit: '수정',
    import: '일괄 추가',
    importConfirm: '총 {count}명의 선수를 추가하시겠습니까? (중복 선수 자동 제외)',
    searchPlayerPlaceholder: '선수 이름, 부수, 클럽 검색...',
    clearSearch: '지우기',
    noSearchResults: "'{query}'에 대한 검색 결과가 없습니다.",
    previewDisplayName: '미리보기: [{club}] {name}',
    playerNameLabel: '선수 이름 (부수 포함)',
    playerNamePlaceholder: '예: 1홍길동',
    playerClubLabel: '소속 클럽',
    playerClubPlaceholder: '미입력 시 기본클럽으로 저장',
    saveChanges: '수정 완료',
    exportSelectTitle: '내보낼 대상 선택',
    exportAllPlayers: '전체 선수 명단',
    pasteListTitle: '선수 명단 일괄 추가',
    newClubTitle: '새 클럽 추가',
    clubNamePlaceholder: '클럽 이름 입력 (예: 청마산성)',
    pasteListBtn: '📋 명단 텍스트로 일괄 추가',
    notice: '알림',
    enterName: '이름을 입력해주세요.',
    alreadyRegistered: '이미 등록된 선수입니다.',
    clubCreateHint: '새 클럽 탭이 선택되었습니다. 선수를 추가하면 클럽이 생성됩니다.',
    noPlayerImport: '가져올 선수 명단이 없습니다.',
    importConfirmTitle: '선수 명단 일괄 추가',
    importConfirmMsg: '총 {count}명의 선수를 [{club}] 탭에 추가하시겠습니까? (중복 선수 자동 제외)',
    cancel: '취소',
    addBtn: '추가하기',
    noPlayersToExport: '내보낼 선수가 없습니다.',
    exportListTitle: '선수 명단 내보내기',
    exportSuccess: '내보내기 완료',
    exportSuccessMsg: '선택된 선수 명단이 클립보드에 복사되었습니다.',
    pasteModalTitle: '선수 명단 일괄 추가',
    pasteModalDesc: '카톡이나 메모장에서 복사한 선수 명단을 아래에 붙여넣으세요.\n(쉼표, 띄어쓰기, 줄바꿈으로 자동 구분되며 기존 선수와 중복된 이름은 제외됩니다.)',
    pastePlaceholder: '예시: 1홍길동, 2이순신 3강감찬...',
    registeredCount: '등록된 선수: {count}명',
    deleteClubBtn: '클럽 삭제',
    delClubTitle: '클럽 삭제',
    delClubMsg: '[{club}] 클럽과 소속된 선수 {count}명을 모두 삭제하시겠습니까?',
    delete: '삭제',
    noPlayersInClub: '등록된 선수가 없습니다.',
    selectGroupAlert: '조를 먼저 선택하거나 생성해주세요.',
    minPlayersReq: '최소 3명 이상 선택해주세요.',
    leagueMaxError: '리그전은 한 조당 최대 20명까지 권장합니다.',
    matchWarningTitle: '경기 초기화 경고',
    matchWarningDesc: '이미 입력된 경기 결과가 있습니다.\n대진표를 새로 생성하면 현재 점수가 모두 초기화됩니다.',
    apply: '진행',
    resetAlertTitle: '조 초기화',
    resetAlertDesc: '현재 조의 선수 명단과 점수가 모두 삭제됩니다. 진행하시겠습니까?',
    reset: '초기화',
    needPermission: '권한 필요',
    permissionDesc: '갤러리 접근 권한이 필요합니다.',
    saveSuccess: '저장 완료',
    saveImageSuccess: '이미지가 갤러리에 저장되었습니다.',
    error: '오류',
    warning: '경고',
    saveFailed: '이미지 저장에 실패했습니다.',
    noMatchToSave: '저장할 경기 기록지가 없습니다.',
    individualSaveDone: '총 {count}장의 개별 기록지가 저장되었습니다.',
    saveBracket: '명단 저장',
    saveBracketTitle: '현재 조 명단 저장',
    bracketNamePlaceholder: '저장할 이름 (예: A조 예선명단)',
    enterBracketName: '저장할 명단 이름을 입력해주세요.',
    save: '저장',
    bracketSaved: '명단이 안전하게 저장되었습니다.',
    loadBracketTitle: '저장된 명단 불러오기',
    noSavedBrackets: '저장된 명단이 없습니다.',
    deleteBracketTitle: '명단 삭제',
    deleteBracketMsg: '저장된 명단을 삭제하시겠습니까?',
    leagueTitle: '리그전 (조별 예선)',
    prelimSetup: '리그전 (조별 예선) 편성',
    addGroup: '+ 조 추가',
    loadSavedBtn: '📂 불러오기',
    saveGroupBtn: '💾 명단 저장',
    groupSetupTitle: '{groupName} 편성 ({count}/20명)',
    delGroup: '조 삭제',
    selectFromDb: '선수 DB에서 터치하여 추가:',
    loadFromDb: '공용 선수 DB에서 선택:',
    swipeInstruction: '※ 아래 선수 이름을 터치하면 현재 조에 추가됩니다. (좌우 스크롤)',
    noMorePlayers: '추가할 수 있는 남은 선수가 없습니다.',
    noAvailablePlayers: '추가할 수 있는 남은 선수가 없습니다.',
    confirmedPlayers: '✅ {groupName} 확정 명단 ({count}/20명) — 터치 시 제외',
    noSelectedPlayers: '선택된 선수가 없습니다.',
    enterBoardBtn: '{groupName} 현황판 입장 →',
    resetBoardBtn: '초기화',
    genMatchesBtn: '대진표 생성 및 경기 시작',
    rankingCriteria: '순위 산정 기준 설정',
    rankingMethodTitle: '순위 산정 기준 설정',
    byPoints: '승점(득점) 우선제',
    rankPoints: '승점(득점) 우선제',
    byWins: '다승(승수) 우선제',
    rankWins: '다승(승수) 우선제',
    savedGroupsInfo: '📂 저장된 명단 템플릿 (최대 10개)',
    saveCurrentList: '💾 현재 명단 저장',
    noSavedGroups: '저장된 명단 템플릿이 없습니다.',
    template: '명단 #{index}',
    load: '불러오기',
    saveListEmpty: '저장할 선수가 없습니다. 먼저 조에 선수를 추가해주세요.',
    saveListMax: '명단 템플릿은 최대 10개까지 저장할 수 있습니다.',
    saveListSuccess: '현재 조 선수 명단이 저장되었습니다.',
    loadGroupSuccess: '저장된 선수 명단을 불러왔습니다.',
    genLeagueBtn: '대진표 생성 및 경기 시작',
    backToSetup: '← 조 편성',
    boardTitle: '{groupName} 현황판',
    prelimBoard: '{groupName} 현황판',
    leagueBoardTitle: '{groupName} 대진 현황판',
    saveProgress: '💾 저장확인',
    saveProgressMsg: '현재까지 입력된 모든 경기 점수와 순위가 실시간으로 저장되었습니다.',
    waitingLeagueStart: '⏳ 아직 [{groupName}]의 리그전 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    summaryBtn: '🏆 전체 조 순위',
    summaryTitle: '🏆 전체 조 상위권 요약',
    noDataGroup: '아직 편성된 경기가 없습니다.',
    saveImage: '📸 이미지 저장',
    colorOn: '🎨 색상 ON',
    colorOff: '🎨 색상 OFF',
    colorMode: '🎨 색상 구분',
    matchOrder: '진행 순서:',
    matchScoreInput: '경기별 점수 입력 (심판 자동 배정)',
    scoreBoard: '📝 경기별 점수 입력 (심판 자동 배정)',
    spectatorScoreBoard: '📋 경기별 진행 현황 (실시간)',
    sortOrder: '순서순',
    sortDefault: '순서순',
    sortName: '이름순',
    sortClass: '부수순',
    standingsTitle: '{groupName} 순위표 (실시간)',
    detailedStandings: '📊 상세 순위표 (실시간)',
    tieBreakerBtn: '⚖️ 동률 순위 수동 결정',
    tieBreakerTitle: '동률 순위 수동 결정',
    tieBreakerDesc: '승패, 득점, 득실차, 승자승이 모두 같은 동률 선수가 있습니다.\n추첨(가위바위보 등) 결과에 따라 우선 순위를 지정하세요.',
    tiePriorityNone: '미지정',
    tiePriority1: '1순위 (상위)',
    tiePriority2: '2순위',
    tiePriority3: '3순위',
    tiePriority4: '4순위',
    tieNotice: '※ 동률 발생! 추첨 후 상단 [동률 순위 수동 결정]을 눌러주세요.',
    rank: '순위',
    player: '선수',
    name: '선수명',
    winLose: '승/패',
    winLoss: '승/패',
    winLossFormat: '{win}승 {lose}패',
    points: '득점',
    totalPoints: '총점',
    diff: '득실',
    leagueRankLine: '{rank}위: {name} ({win}승 {lose}패 / {pts}점)',
    leagueResultText: '🔄 [{groupName} 리그전 최종 순위]\n\n{text}',
    saveResultImage: '📸 결과 이미지 저장 / 출력',
    printBtn: '🖨️ 결과 인쇄하기',
    selectSaveOption: '저장 및 출력 옵션 선택',
    saveBoardImage: '현황판(교차표) 이미지 저장',
    saveGrid: '현황판(교차표) 이미지 저장',
    saveStandingsImage: '상세 순위표 이미지 저장',
    saveStandings: '상세 순위표 이미지 저장',
    saveAllScorecards: '심판 기록지 전체(모아찍기) 저장',
    savePrintableScorecards: '심판 기록지 전체(모아찍기) 저장',
    saveEachScorecard: '개별 경기 심판 기록지 (1장씩 저장)',
    saveIndividualScorecards: '개별 경기 심판 기록지 (1장씩 저장)',
    allGroupsSummary: '전체 조 상위권 요약',
    noGroupsCreated: '생성된 조가 없습니다.',
    noPlayersRegistered: '등록된 선수 없음',
    saveSummaryImage: '📸 요약표 이미지 저장',
    close: '닫기',
    groupNameInputTitle: '새 그룹(조) 이름 입력',
    groupNamePlaceholder: '예: 2조, B조, 4부리그 등',
    matchNumber: '제 {num}경기 | 심판: {ref}',
    scorecardTitle: '{groupName} 심판 기록지 (제{num}경기)',
    referee: '심판: {ref}',
    gameNum: '{num}세트',
    sign: '서명',
    waiting: '대기',
    bye: '부전승',
    integrated: '통합부',
    upperBracket: '상위부',
    lowerBracket: '하위부',
    noImportData: '가져올 리그전 데이터가 없거나 해당 순위 선수가 없습니다.',
    importSuccess: '리그전 순위를 반영하여 총 {count}명의 시드를 자동 배정했습니다.',
    groupRank: '{group}조 {rank}위',
    maxPlayersReq: '최대 256명까지 가능합니다.',
    notFinished: '아직 결승전이 완료되지 않았습니다.',
    tourneyResultText: '🏆 [{groupName} 토너먼트 최종 결과]\n\n🥇 우승: {winner}\n🥈 준우승: {runnerUp}\n🥉 공동 3위: {thirds}',
    none: '없음',
    bracketBoard: '{groupName} 대진표',
    tournamentBracket: '{groupName} ({size}강 대진표)',
    finals: '결승',
    roundOf: '{size}강',
    saveFullImage: '전체 대진표 이미지 저장',
    selectWinner: '승자 선택',
    wait: '대기중',
    matchScorecardTitle: '{groupName} 경기 기록지',
    matchRefAndTable: '심판: {ref} | 코트: ____',
    finalScore: '최종 세트 스코어:',
    finalWinner: '최종 승자: ______________________ (서명)',
    tournamentSetupTitle: '{groupName} 설정',
    goToActiveGame: '대진표 →',
    basicInfo: '기본 정보 설정',
    importLeague: '리그전 결과 불러오기',
    manualSelect: '직접 인원/시드 설정',
    rankRange: '순위 범위:',
    toRank: '위까지',
    importBtn: '리그전 순위 자동 불러오기',
    importedCount: '불러온 선수 명단 ({count}명):',
    totalPlayers: '총 참가 인원 (2~256명)',
    prelimGroups: '예선 조 개수 (시드 분산용)',
    autoByeInfo: '* 자동 {size}강 편성 (부전승 {byes}명 자동 배치)',
    seedAssignment: '시드 배정 (강자 분산)',
    seedSlot: '{num}번 시드',
    unselected: '미지정(랜덤)',
    genBracketBtn: '대진표 생성하기',
    editPlayerTitle: '선수 정보 수정',
    editPlayerDesc: '이름이나 부수 오타를 수정하면 현재 열려 있는 모든 대회 대진표와 명단에도 자동 반영됩니다.',
    editPlayerNameLabel: '선수 이름 (부수 포함)',
    editPlayerClubLabel: '소속 클럽',
    saveEditBtn: '수정 완료',
    syncSaving: '저장 중...',
    syncSaved: '✓ 자동 저장됨',
    syncError: '⚠️ 저장 재시도',
    waitingTourneyStart: '⏳ 아직 [{groupName}]의 토너먼트 대진표가 생성되지 않았습니다.\n운영자가 대진표를 생성하면 실시간으로 표시됩니다.',
    bracketLockedBanner: '🔒 대진표 생성 완료 (잠금 보호 중) — 선수 관리 DB의 이름·부수 오타 수정만 자동 반영되며, 대진표 변경은 [초기화] 후 가능합니다.',
    bracketLockedAlertTitle: '대진표 잠금 보호 안내',
    bracketLockedAlertDesc: '이미 대진표가 생성되어 명단이나 설정을 임의로 변경할 수 없습니다.\n이름·부수 오타는 [선수 관리 DB]에서 수정하면 자동 반영되며, 대진표를 새로 짜려면 먼저 [초기화]를 눌러주세요.',
    manualSec1Title: '👥 1. 공용 선수 관리 DB',
    manualS1B1Title: '전체 대회 공용 DB:',
    manualS1B1Desc: '한 번 등록한 클럽과 선수 명단은 개설되는 모든 대회에서 공통으로 불러와 사용할 수 있습니다.',
    manualS1B2Title: '이름 앞 숫자(부수) 자동 정렬:',
    manualS1B2Desc: "이름 앞에 부수를 적으면(예: '1홍길동', '2김철수') 부수순 및 가나다순으로 자동 정렬됩니다.",
    manualS1B3Title: '오타 수정 일괄 반영:',
    manualS1B3Desc: '선수 DB에서 이름이나 부수 오타를 수정하면 대진표와 기록지에도 즉시 반영됩니다.',
    manualS1B4Title: '부수 자동 정렬 및 오타 일괄 반영:',
    manualS1B4Desc: "이름 앞에 부수를 적으면(예: '1홍길동', '2김철수') 부수순 및 가나다순으로 자동 정렬되며, 수정 시 대진표와 기록지에도 즉시 반영됩니다.",
    manualSec2Title: '🔄 2. 리그전 (조별 예선)',
    manualS2B0Title: '공용 DB 연동 및 대진 잠금:',
    manualS2B0Desc: '공용 선수 DB에서 선수를 선택해 조를 편성하며, 예선 종료 후 대진표 잠금 버튼으로 점수 수정 및 초기화를 보호할 수 있습니다.',
    manualS2B1Title: '다중 조 운영 및 공정 배정:',
    manualS2B1Desc: '조를 자유롭게 추가하고, 연속 경기를 피하며 심판을 공평하게 자동 배정합니다.',
    manualS2B2Title: '실시간 순위 및 동률 결정:',
    manualS2B2Desc: '점수 입력 즉시 승패·득점·득실·승자승 순위가 계산되며, 완전 동률 시 수동으로 순위를 지정할 수 있습니다.',
    manualS2B3Title: '다중 기기 동시 점수 입력:',
    manualS2B3Desc: '여러 명의 진행자가 각자 폰에서 동시에 점수를 입력해도 경기별로 안전하게 병합 저장됩니다.',
    manualSec3Title: '🏆 3. 토너먼트 (본선 대진)',
    manualS3B1Title: '자동 부전승 및 스네이크 시드:',
    manualS3B1Desc: '8강~256강 대진표를 자동 생성하고, 1·2번 시드를 양 끝으로 분산 배치합니다.',
    manualS3B2Title: '리그전 순위 자동 연동:',
    manualS3B2Desc: '예선 성적(예: 각 조 1~2위 상위부, 3~4위 하위부)을 버튼 하나로 불러와 본선 시드를 자동 배정합니다.',
    manualS3B3Title: '기록지 및 대진표 출력:',
    manualS3B3Desc: '대진표의 경기를 터치하면 1:1 경기 기록지를 이미지로 저장하거나 전체 대진표를 인쇄할 수 있습니다.',
    manualS3B4Title: '승자 선택 및 번복 기능:',
    manualS3B4Desc: '승리한 선수를 터치하면 다음 라운드로 자동 진출하며, 잘못 입력 시 언제든 수정할 수 있습니다.',
    manualSec4Title: '👑 4. 등급별 권한 안내',
    manualS4B1Title: '최고 관리자:',
    manualS4B1Desc: '대회 생성/삭제 및 운영자·진행자 계정을 발급하거나 권한을 부여·해제할 수 있습니다.',
    manualS4B2Title: '운영자:',
    manualS4B2Desc: '공용 선수 DB 관리, 조 편성, 대진표 생성/초기화, 점수 및 승자 입력 등 모든 경기 운영 기능을 수행합니다.',
    manualS4ScorerTitle: '진행자:',
    manualS4ScorerDesc: '선수 DB 및 조 편성 설정 화면은 볼 수 없으며, 리그전 점수 입력·수정과 토너먼트 승자 입력·수정만 수행할 수 있습니다.',
    manualS4B3Title: '일반 관전자:',
    manualS4B3Desc: '별도 로그인 없이 진행 중인 대회를 선택해 실시간 현황판, 순위표, 토너먼트 대진표를 관전할 수 있습니다.'
  },
  en: {
    appName: 'Table Tennis Live Manager',
    langSwitch: '한국어',
    superAdminBanner: '👑 Super Admin Mode (Create Tournaments · Manage Roles · Full Control)',
    adminBanner: '🛡️ Operator Mode (Player DB · Group Setup · Score/Bracket Control)',
    scorerBanner: '✍️ Scorer Mode (League Score & Tournament Winner Entry Only)',
    spectatorBanner: '👀 Spectator Mode (Read-Only Live Boards & Brackets)',
    playerDbBtn: '👥 Global Player DB',
    leagueBtn: '🔄 League (Group Stage)',
    leagueScoreBtn: '🔄 League (Score Entry)',
    leagueSpectateBtn: '🔄 League Board (Live View)',
    tournamentBtn: '🏆 Tournament (Knockout)',
    tournamentScoreBtn: '🏆 Tournament (Winner Entry)',
    tournamentSpectateBtn: '🏆 Tournament Bracket (Live)',
    manualBtn: '📖 User Manual',
    backToMain: '← Main',
    backToTournaments: '◀ Tournaments',
    manualTitle: 'User Manual',
    playerManagerTitle: 'Global Player DB',
    addClubBtn: '+ Club',
    export: 'Export',
    all: 'All',
    defaultClub: 'Default Club',
    addingToClubHint: 'Adding players to [{club}] (Shared across all tournaments).',
    nameInputPlaceholder: 'Player Name (e.g., 1John)',
    add: 'Add',
    edit: 'Edit',
    import: 'Import',
    importConfirm: 'Add {count} players? (Duplicates excluded)',
    searchPlayerPlaceholder: 'Search player name, division, club...',
    clearSearch: 'Clear',
    noSearchResults: "No results found for '{query}'.",
    previewDisplayName: 'Preview: [{club}] {name}',
    playerNameLabel: 'Player Name (with division)',
    playerNamePlaceholder: 'e.g., 1John',
    playerClubLabel: 'Club',
    playerClubPlaceholder: 'Leave blank for Default Club',
    saveChanges: 'Save Changes',
    exportSelectTitle: 'Select Export Target',
    exportAllPlayers: 'All Players',
    pasteListTitle: 'Bulk Add Players',
    newClubTitle: 'Add New Club',
    clubNamePlaceholder: 'Enter club name',
    pasteListBtn: '📋 Bulk Add via Text',
    notice: 'Notice',
    enterName: 'Please enter a name.',
    alreadyRegistered: 'Player already registered.',
    clubCreateHint: 'New club tab selected. Add a player to create it.',
    noPlayerImport: 'No players found to import.',
    importConfirmTitle: 'Bulk Add Players',
    importConfirmMsg: 'Add {count} players to [{club}]? (Duplicates excluded)',
    cancel: 'Cancel',
    addBtn: 'Add',
    noPlayersToExport: 'No players to export.',
    exportListTitle: 'Export Player List',
    exportSuccess: 'Export Complete',
    exportSuccessMsg: 'Selected player list copied to clipboard.',
    pasteModalTitle: 'Bulk Add Players',
    pasteModalDesc: 'Paste player list below.\n(Separated by commas, spaces, or newlines. Duplicates are excluded.)',
    pastePlaceholder: 'e.g., 1John, 2Jane 3Mike...',
    registeredCount: 'Registered: {count}',
    deleteClubBtn: 'Delete Club',
    delClubTitle: 'Delete Club',
    delClubMsg: 'Delete [{club}] and all {count} players in it?',
    delete: 'Delete',
    noPlayersInClub: 'No players registered.',
    selectGroupAlert: 'Please select or create a group first.',
    minPlayersReq: 'Please select at least 3 players.',
    leagueMaxError: 'Maximum 20 players per group recommended.',
    matchWarningTitle: 'Reset Warning',
    matchWarningDesc: 'Existing match scores will be reset if you regenerate the schedule.',
    apply: 'Proceed',
    resetAlertTitle: 'Reset Group',
    resetAlertDesc: 'Delete all players and scores in this group?',
    reset: 'Reset',
    needPermission: 'Permission Required',
    permissionDesc: 'Gallery access permission is needed.',
    saveSuccess: 'Saved',
    saveImageSuccess: 'Image saved to gallery.',
    error: 'Error',
    warning: 'Warning',
    saveFailed: 'Failed to save image.',
    noMatchToSave: 'No scorecards to save.',
    individualSaveDone: 'Saved {count} individual scorecards.',
    saveBracket: 'Save List',
    saveBracketTitle: 'Save Current Roster',
    bracketNamePlaceholder: 'Name (e.g., Group A Roster)',
    enterBracketName: 'Please enter a name.',
    save: 'Save',
    bracketSaved: 'Roster saved.',
    loadBracketTitle: 'Load Saved Roster',
    noSavedBrackets: 'No saved rosters.',
    deleteBracketTitle: 'Delete Roster',
    deleteBracketMsg: 'Delete this saved roster?',
    leagueTitle: 'League (Group Stage)',
    prelimSetup: 'League (Group Stage) Setup',
    addGroup: '+ Add Group',
    loadSavedBtn: '📂 Load',
    saveGroupBtn: '💾 Save List',
    groupSetupTitle: '{groupName} Setup ({count}/20)',
    delGroup: 'Delete Group',
    selectFromDb: 'Tap from Player DB to add:',
    loadFromDb: 'Select from Global Player DB:',
    swipeInstruction: '※ Tap a player below to add to this group. (Scroll horizontally)',
    noMorePlayers: 'No more players available.',
    noAvailablePlayers: 'No more players available.',
    confirmedPlayers: '✅ {groupName} Roster ({count}/20) — Tap to remove',
    noSelectedPlayers: 'No players selected.',
    enterBoardBtn: 'Enter {groupName} Board →',
    resetBoardBtn: 'Reset',
    genMatchesBtn: 'Generate Schedule & Start',
    rankingCriteria: 'Ranking Criteria',
    rankingMethodTitle: 'Ranking Criteria',
    byPoints: 'Points First',
    rankPoints: 'Points First',
    byWins: 'Wins First',
    rankWins: 'Wins First',
    savedGroupsInfo: '📂 Saved Roster Templates (Max 10)',
    saveCurrentList: '💾 Save Current List',
    noSavedGroups: 'No saved roster templates.',
    template: 'List #{index}',
    load: 'Load',
    saveListEmpty: 'No players to save. Add players to the group first.',
    saveListMax: 'You can save up to 10 roster templates.',
    saveListSuccess: 'Current group roster saved.',
    loadGroupSuccess: 'Saved roster loaded.',
    genLeagueBtn: 'Generate Schedule & Start',
    backToSetup: '← Setup',
    boardTitle: '{groupName} Board',
    prelimBoard: '{groupName} Board',
    leagueBoardTitle: '{groupName} Match Matrix',
    saveProgress: '💾 Save',
    saveProgressMsg: 'All scores and standings have been saved in real time.',
    waitingLeagueStart: '⏳ League schedule for [{groupName}] has not been generated yet.\nIt will appear automatically once an operator creates it.',
    summaryBtn: '🏆 Summary',
    summaryTitle: '🏆 All Groups Summary',
    noDataGroup: 'No matches scheduled yet.',
    saveImage: '📸 Save Image',
    colorOn: '🎨 Color ON',
    colorOff: '🎨 Color OFF',
    colorMode: '🎨 Color Mode',
    matchOrder: 'Order:',
    matchScoreInput: 'Match Scores (Auto Referee)',
    scoreBoard: '📝 Match Scores (Auto Referee)',
    spectatorScoreBoard: '📋 Match Results (Live)',
    sortOrder: 'By Order',
    sortDefault: 'Order',
    sortName: 'By Name',
    sortClass: 'By Class',
    standingsTitle: '{groupName} Standings (Live)',
    detailedStandings: '📊 Detailed Standings (Live)',
    tieBreakerBtn: '⚖️ Manual Tie-Breaker',
    tieBreakerTitle: 'Manual Tie-Breaker',
    tieBreakerDesc: 'Players are completely tied. Assign priority based on draw/RPS.',
    tiePriorityNone: 'None',
    tiePriority1: '1st (Higher)',
    tiePriority2: '2nd',
    tiePriority3: '3rd',
    tiePriority4: '4th',
    tieNotice: '※ Tie detected! Use [Manual Tie-Breaker] above after drawing lots.',
    rank: 'Rank',
    player: 'Player',
    name: 'Player',
    winLose: 'W/L',
    winLoss: 'W/L',
    winLossFormat: '{win}W {lose}L',
    points: 'Pts',
    totalPoints: 'Pts',
    diff: 'Diff',
    leagueRankLine: '#{rank}: {name} ({win}W {lose}L / {pts} pts)',
    leagueResultText: '🔄 [{groupName} League Standings]\n\n{text}',
    saveResultImage: '📸 Save / Export Image',
    printBtn: '🖨️ Print Results',
    selectSaveOption: 'Select Export Option',
    saveBoardImage: 'Save Matrix Board Image',
    saveGrid: 'Save Matrix Board Image',
    saveStandingsImage: 'Save Standings Image',
    saveStandings: 'Save Standings Image',
    saveAllScorecards: 'Save All Scorecards (Combined)',
    savePrintableScorecards: 'Save All Scorecards (Combined)',
    saveEachScorecard: 'Save Individual Scorecards',
    saveIndividualScorecards: 'Save Individual Scorecards',
    allGroupsSummary: 'All Groups Summary',
    noGroupsCreated: 'No groups created.',
    noPlayersRegistered: 'No players registered',
    saveSummaryImage: '📸 Save Summary Image',
    close: 'Close',
    groupNameInputTitle: 'New Group Name',
    groupNamePlaceholder: 'e.g., Group 2, Group B',
    matchNumber: 'Match {num} | Ref: {ref}',
    scorecardTitle: '{groupName} Scorecard (Match {num})',
    referee: 'Ref: {ref}',
    gameNum: 'Set {num}',
    sign: 'Sign',
    waiting: 'TBD',
    bye: 'BYE',
    integrated: 'Open',
    upperBracket: 'Upper',
    lowerBracket: 'Lower',
    noImportData: 'No league data or matching players found.',
    importSuccess: 'Auto-seeded {count} players from league standings.',
    groupRank: 'Grp {group} #{rank}',
    maxPlayersReq: 'Maximum 256 players allowed.',
    notFinished: 'Finals not yet completed.',
    tourneyResultText: '🏆 [{groupName} Tournament Results]\n\n🥇 1st: {winner}\n🥈 2nd: {runnerUp}\n🥉 3rd: {thirds}',
    none: 'None',
    bracketBoard: '{groupName} Bracket',
    tournamentBracket: '{groupName} (Round of {size})',
    finals: 'Finals',
    roundOf: 'Round of {size}',
    saveFullImage: 'Save Full Bracket Image',
    selectWinner: 'Select Winner',
    wait: 'Waiting',
    matchScorecardTitle: '{groupName} Match Card',
    matchRefAndTable: 'Ref: {ref} | Table: ____',
    finalScore: 'Final Set Score:',
    finalWinner: 'Winner: ______________________ (Sign)',
    tournamentSetupTitle: '{groupName} Setup',
    goToActiveGame: 'Bracket →',
    basicInfo: 'Basic Settings',
    importLeague: 'Import League Results',
    manualSelect: 'Manual Setup',
    rankRange: 'Rank Range:',
    toRank: 'to',
    importBtn: 'Auto-Import League Standings',
    importedCount: 'Imported Players ({count}):',
    totalPlayers: 'Total Players (2~256)',
    prelimGroups: 'Prelim Groups (for seeding)',
    autoByeInfo: '* Auto {size}-slot bracket ({byes} BYEs)',
    seedAssignment: 'Seed Assignment',
    seedSlot: 'Seed #{num}',
    unselected: 'Random',
    genBracketBtn: 'Generate Bracket',
    editPlayerTitle: 'Edit Player Info',
    editPlayerDesc: 'Changes to player name or division will automatically update across active brackets and lists.',
    editPlayerNameLabel: 'Player Name (with division)',
    editPlayerClubLabel: 'Club',
    saveEditBtn: 'Save Changes',
    syncSaving: 'Saving...',
    syncSaved: '✓ Saved',
    syncError: '⚠️ Retry Save',
    waitingTourneyStart: '⏳ Tournament bracket for [{groupName}] has not been generated yet.\nIt will appear automatically once an operator creates it.',
    bracketLockedBanner: '🔒 Bracket Generated (Locked) — Only Player DB name/division typo edits are synced automatically. Click [Reset] to rebuild.',
    bracketLockedAlertTitle: 'Bracket Locked',
    bracketLockedAlertDesc: 'This bracket is already generated and locked. Edit player typos in [Player DB] to sync automatically, or click [Reset] first to rebuild.',
    manualSec1Title: '👥 1. Global Player DB',
    manualS1B1Title: 'Shared Across Tournaments:',
    manualS1B1Desc: 'Clubs and players registered here are shared across all tournaments.',
    manualS1B2Title: 'Auto Division Sorting:',
    manualS1B2Desc: "Prefix names with division numbers (e.g., '1John') for automatic sorting.",
    manualS1B3Title: 'Live Typo Sync:',
    manualS1B3Desc: 'Editing a player name or division in the DB automatically updates active brackets.',
    manualS1B4Title: 'Auto Division Sorting & Live Typo Sync:',
    manualS1B4Desc: "Prefix names with division numbers (e.g., '1John') for automatic sorting, and any edits sync automatically across active brackets.",
    manualSec2Title: '🔄 2. League (Group Stage)',
    manualS2B0Title: 'Global DB Integration & Bracket Lock:',
    manualS2B0Desc: 'Select players from the Global DB to form groups, and lock completed league brackets to protect scores and rosters.',
    manualS2B1Title: 'Fair Scheduling:',
    manualS2B1Desc: 'Minimizes consecutive matches and assigns referees fairly.',
    manualS2B2Title: 'Live Standings & Tie-Breakers:',
    manualS2B2Desc: 'Calculates wins, points, diff, head-to-head, plus manual tie-breakers.',
    manualS2B3Title: 'Multi-Device Concurrent Scoring:',
    manualS2B3Desc: 'Multiple scorers can enter match results simultaneously without overwriting each other.',
    manualSec3Title: '🏆 3. Tournament',
    manualS3B1Title: 'Auto BYEs & Snake Seed:',
    manualS3B1Desc: 'Creates 8~256 bracket and separates strong players.',
    manualS3B2Title: 'League Integration:',
    manualS3B2Desc: 'Automatically import players based on league rankings to create Upper/Lower brackets.',
    manualS3B3Title: 'Scorecards & Bracket Export:',
    manualS3B3Desc: 'Tap a match to export a 1:1 scorecard or save the entire bracket.',
    manualS3B4Title: 'Winner Selection:',
    manualS3B4Desc: 'Tap winner to advance or modify results anytime.',
    manualSec4Title: '👑 4. Role & Permission System',
    manualS4B1Title: 'Super Admin:',
    manualS4B1Desc: 'Can create/delete tournaments and create or manage operator/scorer permissions.',
    manualS4B2Title: 'Operator (Admin):',
    manualS4B2Desc: 'Full editing access to players, groups, scores, and brackets in real time.',
    manualS4ScorerTitle: 'Scorer:',
    manualS4ScorerDesc: 'Cannot view Player DB or bracket setup screens; can only enter and modify match scores and winners.',
    manualS4B3Title: 'Spectator (Guest):',
    manualS4B3Desc: 'Read-only live access to boards and brackets without editing risk.'
  }
};

const TranslationContext = createContext();
const AuthContext = createContext();
const TournamentContext = createContext();

// Part 3. 다국어(한/영) 사전 및 전역 Context 끝까지







// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달
// 주요 내용: 웹 브라우저 스크롤·인쇄(@media print) CSS 주입 및 과거 캐시/서비스워커 정리, 최초 접속·재접속 시 Firestore 서버 강제 최신 동기화(getDocFromServer, enableNetwork), Firebase Auth 상태 및 userRoles, global/playerDB, 선택된 tournaments/{id} 실시간 구독(onSnapshot), 운영자 로그인 모달(isLoginModal) 및 신규 운영자 계정 신청 화면(isSignupScreen).

function createDefaultLeagueSessions() {
  return [{ id: 'g1', name: '1조', players: [], matches: [], tieBreakers: {} }];
}

function createDefaultTourneySessions(t) {
  return [
    {
      id: 't1',
      name: t('integrated'),
      isActive: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    },
    {
      id: 't2',
      name: t('upperBracket'),
      isActive: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    },
    {
      id: 't3',
      name: t('lowerBracket'),
      isActive: false,
      importMode: false,
      rankStart: '3',
      rankEnd: '4',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    }
  ];
}

// ==========================================
// 🚀 메인 App 컴포넌트
// ==========================================
export default function App() {
  const [locale, setLocale] = useState('ko');
  const [user, setUser] = useState(null);
  const [userName, setUserName] = useState('');
  const [role, setRole] = useState('guest'); // 'guest' | 'scorer' | 'admin' | 'superadmin'
  const [activeTourneyId, setActiveTourneyId] = useState(null);
  const [showGlobalManual, setShowGlobalManual] = useState(false);
  const [showGlobalPlayerDb, setShowGlobalPlayerDb] = useState(false);

  // 전체 대회 공용 선수 관리 DB 상태 (global/playerDB)
  const [globalPlayers, setGlobalPlayers] = useState([]);
  const [globalDbExists, setGlobalDbExists] = useState(null);
  const hasServerSyncedGlobalRef = useRef(false);

  // 선택된 대회의 실시간 동기화 상태
  const [tourneyName, setTourneyName] = useState('');
  const [leagueSessions, setLeagueSessions] = useState([]);
  const [tourneySessions, setTourneySessions] = useState([]);
  const [rankingSystem, setRankingSystem] = useState('points');
  const [savedTemplates, setSavedTemplates] = useState([]);

  // 공용 운영자 로그인 모달 상태 (로그인 전용)
  const [isLoginModal, setIsLoginModal] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPw, setLoginPw] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  // 신규 운영자 계정 등록(권한 신청) 전용 화면 상태
  const [isSignupScreen, setIsSignupScreen] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPw, setSignupPw] = useState('');
  const [signupBusy, setSignupBusy] = useState(false);
  const [signupError, setSignupError] = useState('');

  const isAdmin = role === 'admin' || role === 'superadmin';
  const isScorer = role === 'scorer';
  const canScore = isAdmin || isScorer;

  const t = useCallback(
    (key, params = {}) => {
      let str = translations[locale][key] || translations['ko'][key] || key;
      Object.keys(params).forEach((k) => {
        str = str.split(`{${k}}`).join(String(params[k] ?? ''));
      });
      return str;
    },
    [locale]
  );

  // 1. 웹 브라우저 인쇄·스크롤 최적화 및 과거 서비스워커/캐시 스토리지 정리
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      if (!document.getElementById('tt-manager-web-style')) {
        const style = document.createElement('style');
        style.id = 'tt-manager-web-style';
        style.innerHTML = `
          html, body {
            width: 100%;
            height: 100%;
            margin: 0;
            padding: 0;
            overflow: hidden !important;
          }
          #root {
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            display: flex;
            flex-direction: column;
            overflow: hidden !important;
          }
          input, textarea {
            user-select: auto !important;
            pointer-events: auto !important;
          }
          @media print {
            html, body, #root { position: static; height: auto !important; overflow: visible !important; display: block; }
            div { overflow: visible !important; }
            ::-webkit-scrollbar { display: none; }
          }
        `;
        document.head.appendChild(style);
      }

      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            regs.forEach((reg) => reg.unregister().catch(() => {}));
          })
          .catch(() => {});
      }
      if (typeof window !== 'undefined' && 'caches' in window) {
        window.caches
          .keys()
          .then((keys) => {
            keys.forEach((key) => window.caches.delete(key).catch(() => {}));
          })
          .catch(() => {});
      }
    }
  }, []);

  // 2. 인증 상태 및 실시간 권한(userRoles) 구독
  useEffect(() => {
    let unsubRole = null;

    const unsubAuth = onAuthStateChanged(auth, async (currentUser) => {
      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      setUser(currentUser);
      if (!currentUser) {
        setRole('guest');
        setUserName('');
        return;
      }

      const emailLower = (currentUser.email || '').toLowerCase();
      if (emailLower === SUPER_ADMIN_EMAIL.toLowerCase()) {
        setRole('superadmin');
        setUserName(currentUser.displayName || '최고관리자');
        setDoc(
          doc(db, 'userRoles', currentUser.uid),
          {
            email: currentUser.email,
            role: 'superadmin',
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ).catch(() => {});
        return;
      }

      const roleDocRef = doc(db, 'userRoles', currentUser.uid);
      unsubRole = onSnapshot(
        roleDocRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setUserName(data.name || currentUser.displayName || '');
            if (data.role === 'superadmin') setRole('superadmin');
            else if (data.role === 'admin') setRole('admin');
            else if (data.role === 'scorer') setRole('scorer');
            else setRole('guest');
          } else {
            setRole('guest');
            setUserName(currentUser.displayName || '');
            setDoc(
              roleDocRef,
              {
                name: currentUser.displayName || '',
                email: currentUser.email,
                role: 'guest',
                createdAt: serverTimestamp()
              },
              { merge: true }
            ).catch(() => {});
          }
        },
        () => {
          setRole('guest');
        }
      );
    });

    return () => {
      if (unsubRole) unsubRole();
      unsubAuth();
    };
  }, []);

  // 3-A. 서버 직통 최신 공용 선수 DB 강제 동기화 함수 (로컬 캐시 우회)
  const syncGlobalPlayersFromServer = useCallback(async () => {
    try {
      await enableNetwork(db).catch(() => {});
      const snap = await getDocFromServer(doc(db, 'global', 'playerDB'));
      hasServerSyncedGlobalRef.current = true;
      if (snap.exists()) {
        setGlobalDbExists(true);
        const data = snap.data();
        const rawPlayers = Array.isArray(data.players)
          ? data.players
          : data.players
          ? JSON.parse(data.players)
          : [];
        setGlobalPlayers(sortPlayers(rawPlayers));
      } else {
        setGlobalDbExists(false);
        setGlobalPlayers([]);
      }
    } catch (err) {
      console.warn('Global PlayerDB server sync fallback:', err?.message || err);
    }
  }, []);

  // 3-B. 전체 대회 공용 선수 관리 DB 실시간 구독 (global/playerDB)
  useEffect(() => {
    const unsubGlobalPlayers = onSnapshot(
      doc(db, 'global', 'playerDB'),
      { includeMetadataChanges: true },
      (docSnap) => {
        if (docSnap.metadata?.fromCache && !hasServerSyncedGlobalRef.current && !docSnap.exists()) {
          return;
        }
        if (!docSnap.metadata?.fromCache) {
          hasServerSyncedGlobalRef.current = true;
        }
        if (docSnap.exists()) {
          setGlobalDbExists(true);
          const data = docSnap.data();
          const rawPlayers = Array.isArray(data.players)
            ? data.players
            : data.players
            ? JSON.parse(data.players)
            : [];
          setGlobalPlayers(sortPlayers(rawPlayers));
        } else {
          setGlobalDbExists(false);
          setGlobalPlayers([]);
        }
      },
      (error) => {
        console.warn('Global PlayerDB sync error:', error.message);
      }
    );

    return () => unsubGlobalPlayers();
  }, []);

  // 4-A. 선택된 대회 데이터 서버 직통 강제 동기화 함수
  const syncActiveTourneyFromServer = useCallback(
    async (targetId) => {
      if (!targetId) return;
      try {
        await enableNetwork(db).catch(() => {});
        const snap = await getDocFromServer(doc(db, 'tournaments', targetId));
        if (snap.exists()) {
          const data = snap.data();
          setTourneyName(data.name || '');

          const rawLeague = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          setLeagueSessions(rawLeague.length > 0 ? rawLeague : createDefaultLeagueSessions());

          const rawTourney = Array.isArray(data.tourneySessions)
            ? data.tourneySessions
            : data.tourneySessions
            ? JSON.parse(data.tourneySessions)
            : [];
          const normalizedTourney = deserializeTourneySessionsFromFirestore(rawTourney);
          setTourneySessions(
            normalizedTourney.length > 0 ? normalizedTourney : createDefaultTourneySessions(t)
          );

          setRankingSystem(data.rankingSystem || 'points');

          const rawTpl = Array.isArray(data.savedTemplates)
            ? data.savedTemplates
            : data.savedTemplates
            ? JSON.parse(data.savedTemplates)
            : [];
          setSavedTemplates(rawTpl);
        }
      } catch (err) {
        console.warn('Active tournament server sync fallback:', err?.message || err);
      }
    },
    [t]
  );

  // 4-B. 최초 접속·인증 완료·탭 복귀(pageshow/visibilitychange/focus/online)·재접속 시 최신 서버 정보 자동 반영
  useEffect(() => {
    let cancelled = false;

    const runFreshSync = async () => {
      if (cancelled) return;
      await syncGlobalPlayersFromServer();
      if (!cancelled && activeTourneyId) {
        await syncActiveTourneyFromServer(activeTourneyId);
      }
    };

    runFreshSync();
    if (typeof auth.authStateReady === 'function') {
      auth
        .authStateReady()
        .then(() => {
          if (!cancelled) runFreshSync();
        })
        .catch(() => {});
    }

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        runFreshSync();
      }
    };
    const handlePageShow = () => {
      runFreshSync();
    };
    const handleFocus = () => {
      runFreshSync();
    };
    const handleOnline = () => {
      runFreshSync();
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pageshow', handlePageShow);
      window.addEventListener('focus', handleFocus);
      window.addEventListener('online', handleOnline);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        runFreshSync();
      }
    });

    return () => {
      cancelled = true;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('pageshow', handlePageShow);
        window.removeEventListener('focus', handleFocus);
        window.removeEventListener('online', handleOnline);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
      }
      if (appStateSub && typeof appStateSub.remove === 'function') {
        appStateSub.remove();
      }
    };
  }, [user?.uid, activeTourneyId, syncGlobalPlayersFromServer, syncActiveTourneyFromServer]);

  // 4-C. 선택된 대회 데이터 실시간 구독 (onSnapshot)
  useEffect(() => {
    if (!activeTourneyId) {
      setTourneyName('');
      setLeagueSessions([]);
      setTourneySessions([]);
      setRankingSystem('points');
      setSavedTemplates([]);
      return;
    }

    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId),
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          setTourneyName(data.name || '');

          if (hasServerSyncedGlobalRef.current && globalDbExists === false && isAdmin && data.players) {
            const legacyPlayers = Array.isArray(data.players)
              ? data.players
              : JSON.parse(data.players || '[]');
            if (legacyPlayers.length > 0) {
              setDoc(
                doc(db, 'global', 'playerDB'),
                {
                  players: sortPlayers(legacyPlayers),
                  updatedAt: serverTimestamp()
                },
                { merge: true }
              ).catch(() => {});
            }
          }

          const rawLeague = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          setLeagueSessions(rawLeague.length > 0 ? rawLeague : createDefaultLeagueSessions());

          const rawTourney = Array.isArray(data.tourneySessions)
            ? data.tourneySessions
            : data.tourneySessions
            ? JSON.parse(data.tourneySessions)
            : [];
          const normalizedTourney = deserializeTourneySessionsFromFirestore(rawTourney);
          setTourneySessions(
            normalizedTourney.length > 0 ? normalizedTourney : createDefaultTourneySessions(t)
          );

          setRankingSystem(data.rankingSystem || 'points');

          const rawTpl = Array.isArray(data.savedTemplates)
            ? data.savedTemplates
            : data.savedTemplates
            ? JSON.parse(data.savedTemplates)
            : [];
          setSavedTemplates(rawTpl);
        } else {
          setActiveTourneyId(null);
        }
      },
      (error) => {
        console.warn('Tournament sync error:', error.message);
      }
    );

    return () => unsub();
  }, [activeTourneyId, t, globalDbExists, isAdmin]);

  // 5. 전체 공용 선수 DB 업데이트 헬퍼 (운영자/최고관리자 전용 - 진행자 불가)
  const updateGlobalPlayers = useCallback(
    async (list) => {
      const sorted = sortPlayers(list);
      setGlobalPlayers(sorted);
      if (!isAdmin) return;
      try {
        await enableNetwork(db).catch(() => {});
        await setDoc(
          doc(db, 'global', 'playerDB'),
          {
            players: sorted,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
        hasServerSyncedGlobalRef.current = true;
        setGlobalDbExists(true);
      } catch (e) {
        console.error('Firestore global playerDB update error:', e);
        showNotice('오류', '공용 선수 DB 저장에 실패했습니다.');
      }
    },
    [isAdmin]
  );

  // 6. 선택된 대회 Firestore 실시간 업데이트 헬퍼 (토너먼트 중첩 배열 자동 직렬화 포함)
  const updateTourneyField = useCallback(
    async (field, value) => {
      if (!canScore || !activeTourneyId) return;
      try {
        const payloadValue =
          field === 'tourneySessions' ? serializeTourneySessionsForFirestore(value) : value;
        await setDoc(
          doc(db, 'tournaments', activeTourneyId),
          {
            [field]: payloadValue,
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.error('Firestore update error:', e);
      }
    },
    [canScore, activeTourneyId]
  );

  // 7. 리그전 개별 경기 점수 원자적 병합 업데이트 (복수 진행자·운영자 동시 입력 시 덮어쓰기 방지)
  const updateLeagueMatchScore = useCallback(
    async (sessionId, matchId, s1, s2) => {
      if (!canScore || !activeTourneyId || !sessionId || !matchId) return;
      const completed = s1 !== '' || s2 !== '';

      setLeagueSessions((prev) =>
        prev.map((session) => {
          if (session.id !== sessionId) return session;
          return {
            ...session,
            matches: (session.matches || []).map((m) =>
              m.id === matchId ? { ...m, s1, s2, completed } : m
            )
          };
        })
      );

      try {
        const tourneyRef = doc(db, 'tournaments', activeTourneyId);
        await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(tourneyRef);
          if (!snap.exists()) return;
          const data = snap.data();
          const latestSessions = Array.isArray(data.leagueSessions)
            ? data.leagueSessions
            : data.leagueSessions
            ? JSON.parse(data.leagueSessions)
            : [];
          const mergedSessions = latestSessions.map((session) => {
            if (session.id !== sessionId) return session;
            return {
              ...session,
              matches: (session.matches || []).map((m) =>
                m.id === matchId ? { ...m, s1, s2, completed } : m
              )
            };
          });
          transaction.update(tourneyRef, {
            leagueSessions: mergedSessions,
            updatedAt: serverTimestamp()
          });
        });
      } catch (e) {
        console.error('Firestore match score transaction error:', e);
      }
    },
    [canScore, activeTourneyId]
  );

  // 로그인 전용 처리 함수
  const handleLogin = async () => {
    const email = loginEmail.trim();
    if (!email || loginPw.length < 6) {
      setAuthError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setAuthBusy(true);
    setAuthError('');
    try {
      await signInWithEmailAndPassword(auth, email, loginPw);
      setLoginPw('');
      setIsLoginModal(false);
    } catch (e) {
      setAuthError('로그인 실패: 이메일 또는 비밀번호를 확인해주세요.');
    } finally {
      setAuthBusy(false);
    }
  };

  // 로그인 화면 -> 신규 운영자 계정 등록(권한 신청) 화면 전환
  const openSignupScreen = () => {
    setAuthError('');
    setSignupError('');
    setSignupName('');
    setSignupEmail(loginEmail.trim());
    setSignupPw('');
    setIsLoginModal(false);
    setIsSignupScreen(true);
  };

  // 신규 운영자 계정 등록(권한 신청) 처리 함수
  const handleSignup = async () => {
    const trimmedName = signupName.trim();
    const email = signupEmail.trim();
    if (!trimmedName) {
      setSignupError('이름을 입력해주세요.');
      return;
    }
    if (!email || signupPw.length < 6) {
      setSignupError('올바른 이메일과 6자 이상의 비밀번호를 입력해주세요.');
      return;
    }
    setSignupBusy(true);
    setSignupError('');
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, signupPw);
      await updateProfile(cred.user, { displayName: trimmedName }).catch(() => {});
      const isSuper = email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();
      await setDoc(
        doc(db, 'userRoles', cred.user.uid),
        {
          name: trimmedName,
          email,
          role: isSuper ? 'superadmin' : 'guest',
          createdAt: serverTimestamp()
        },
        { merge: true }
      );
      setSignupName('');
      setSignupEmail('');
      setSignupPw('');
      setIsSignupScreen(false);
      showNotice(
        '신청 완료',
        isSuper
          ? `${trimmedName}님, 최고 관리자 계정으로 등록되었습니다.`
          : `${trimmedName}님의 신규 계정 등록(권한 신청)이 완료되었습니다.\n최고 관리자가 승인하면 운영자 또는 진행자 권한이 활성화됩니다.`
      );
    } catch (e) {
      setSignupError(`계정 등록 오류: ${e.message}`);
    } finally {
      setSignupBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setShowGlobalPlayerDb(false);
    } catch (e) {}
  };

  const handleOpenGlobalPlayerDb = useCallback(() => {
    syncGlobalPlayersFromServer();
    setShowGlobalManual(false);
    setShowGlobalPlayerDb(true);
  }, [syncGlobalPlayersFromServer]);

  const RootWrapper = Platform.OS === 'web' ? View : KeyboardAvoidingView;
  const rootWrapperProps =
    Platform.OS === 'web'
      ? { style: styles.container }
      : { style: styles.container, behavior: Platform.OS === 'ios' ? 'padding' : undefined };

  return (
    <SafeAreaProvider>
      <TranslationContext.Provider
        value={{ locale, toggleLocale: () => setLocale((l) => (l === 'ko' ? 'en' : 'ko')), t }}
      >
        <AuthContext.Provider
          value={{
            user,
            userName,
            role,
            isAdmin,
            isSuperAdmin: role === 'superadmin',
            isScorer,
            canScore,
            activeTourneyId,
            setActiveTourneyId,
            openLoginModal: () => {
              setAuthError('');
              setIsLoginModal(true);
            },
            logout: handleLogout
          }}
        >
          <TournamentContext.Provider
            value={{
              tourneyName,
              globalPlayers,
              updatePlayers: updateGlobalPlayers,
              refreshGlobalPlayers: syncGlobalPlayersFromServer,
              leagueSessions,
              updateLeagueSessions: (sessions) => {
                setLeagueSessions(sessions);
                updateTourneyField('leagueSessions', sessions);
              },
              updateLeagueMatchScore,
              tourneySessions,
              updateTourneySessions: (sessions) => {
                setTourneySessions(sessions);
                updateTourneyField('tourneySessions', sessions);
              },
              rankingSystem,
              updateRankingSystem: (sys) => {
                setRankingSystem(sys);
                updateTourneyField('rankingSystem', sys);
              },
              savedTemplates,
              updateSavedTemplates: (tpls) => {
                setSavedTemplates(tpls);
                updateTourneyField('savedTemplates', tpls);
              }
            }}
          >
            <SafeAreaView style={styles.safeArea}>
              <RootWrapper {...rootWrapperProps}>
                {showGlobalManual ? (
                  <ManualScreen setScreen={() => setShowGlobalManual(false)} />
                ) : showGlobalPlayerDb && isAdmin ? (
                  <PlayerManagerScreen
                    setScreen={() => setShowGlobalPlayerDb(false)}
                    backLabel={t('backToTournaments')}
                  />
                ) : !activeTourneyId ? (
                  <TournamentSelectScreen
                    openManual={() => setShowGlobalManual(true)}
                    openGlobalPlayerDb={handleOpenGlobalPlayerDb}
                  />
                ) : (
                  <MainAppRouter />
                )}
              </RootWrapper>

              {/* 🔐 운영자·진행자 로그인 모달 (로그인 전용 - 열릴 때만 마운트) */}
              {isLoginModal && (
                <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsLoginModal(false)}>
                  <View style={styles.modalBg}>
                    <View style={[styles.modalBox, { padding: 25 }]}>
                      <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 8 }]}>🔐 운영자 · 진행자 로그인</Text>
                      <Text style={{ fontSize: 12, color: '#666', marginBottom: 18, lineHeight: 18 }}>
                        일반 관전자는 로그인 없이 대회를 선택해 바로 관람할 수 있습니다. 최고 관리자, 운영자, 진행자만 로그인하세요.
                      </Text>

                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            marginBottom: 12,
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12
                          }
                        ]}
                        placeholder="이메일 주소"
                        placeholderTextColor="#999"
                        keyboardType="email-address"
                        autoCapitalize="none"
                        value={loginEmail}
                        onChangeText={setLoginEmail}
                      />
                      <TextInput
                        style={[
                          styles.input,
                          {
                            flex: 0,
                            width: '100%',
                            marginBottom: 15,
                            backgroundColor: '#f9f9f9',
                            borderRadius: 8,
                            paddingHorizontal: 12
                          }
                        ]}
                        placeholder="비밀번호 (6자 이상)"
                        placeholderTextColor="#999"
                        secureTextEntry
                        value={loginPw}
                        onChangeText={setLoginPw}
                        onSubmitEditing={handleLogin}
                      />

                      {authError ? (
                        <Text style={{ color: '#EA4335', fontSize: 12, marginBottom: 12 }}>{authError}</Text>
                      ) : null}

                      <TouchableOpacity
                        style={[styles.genBtn, { backgroundColor: '#1A73E8', marginBottom: 14 }]}
                        disabled={authBusy}
                        onPress={handleLogin}
                      >
                        <Text style={styles.genBtnText}>로그인</Text>
                      </TouchableOpacity>

                      <View style={{ borderTopWidth: 1, borderColor: '#eee', paddingTop: 14, marginBottom: 10 }}>
                        <Text style={{ fontSize: 12, color: '#777', textAlign: 'center', marginBottom: 8 }}>
                          운영자·진행자 계정이 없으신가요?
                        </Text>
                        <TouchableOpacity
                          style={[styles.genBtn, { backgroundColor: '#34A853' }]}
                          disabled={authBusy}
                          onPress={openSignupScreen}
                        >
                          <Text style={styles.genBtnText}>신규 계정 등록(권한 신청)</Text>
                        </TouchableOpacity>
                      </View>

                      <TouchableOpacity
                        style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                        onPress={() => setIsLoginModal(false)}
                      >
                        <Text style={{ fontWeight: 'bold', color: '#333' }}>취소</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </Modal>
              )}

              {/* 📝 신규 계정 등록(권한 신청) 전용 화면 (열릴 때만 마운트) */}
              {isSignupScreen && (
                <Modal visible={true} transparent={false} animationType="none" onRequestClose={() => setIsSignupScreen(false)}>
                  <SafeAreaView style={styles.safeArea}>
                    <View style={styles.screenContainer}>
                      <View style={styles.header}>
                        <TouchableOpacity
                          onPress={() => {
                            setIsSignupScreen(false);
                            setIsLoginModal(true);
                          }}
                        >
                          <Text style={styles.backBtn}>← 로그인</Text>
                        </TouchableOpacity>
                        <Text style={styles.headerTitle}>신규 계정 등록(권한 신청)</Text>
                        <TouchableOpacity onPress={() => setIsSignupScreen(false)}>
                          <Text style={[styles.backBtn, { color: '#666' }]}>닫기</Text>
                        </TouchableOpacity>
                      </View>

                      <ScrollView
                        contentContainerStyle={{
                          flexGrow: 1,
                          justifyContent: 'center',
                          alignItems: 'center',
                          padding: 20,
                          paddingBottom: 60
                        }}
                        keyboardShouldPersistTaps="always"
                      >
                        <View
                          style={{
                            width: '100%',
                            maxWidth: 460,
                            backgroundColor: '#fff',
                            padding: 25,
                            borderRadius: 16,
                            borderWidth: 1,
                            borderColor: '#e0e0e0',
                            elevation: 3
                          }}
                        >
                          <Text style={{ fontSize: 36, textAlign: 'center', marginBottom: 10 }}>📝</Text>
                          <Text style={[styles.sectionTitle, { fontSize: 19, textAlign: 'center', marginBottom: 8 }]}>
                            신규 계정 등록(권한 신청)
                          </Text>
                          <Text
                            style={{
                              fontSize: 13,
                              color: '#666',
                              textAlign: 'center',
                              lineHeight: 20,
                              marginBottom: 22
                            }}
                          >
                            이름, 이메일, 비밀번호를 입력하여 계정을 신청하세요.{'\n'}
                            등록 후 최고 관리자가 승인하면 운영자 또는 진행자 권한이 부여됩니다.
                          </Text>

                          <Text style={styles.fieldLabel}>이름</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 14,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="이름을 입력하세요 (예: 홍길동)"
                            placeholderTextColor="#999"
                            value={signupName}
                            onChangeText={setSignupName}
                            maxLength={20}
                          />

                          <Text style={styles.fieldLabel}>이메일</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 14,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="이메일 주소를 입력하세요"
                            placeholderTextColor="#999"
                            keyboardType="email-address"
                            autoCapitalize="none"
                            value={signupEmail}
                            onChangeText={setSignupEmail}
                          />

                          <Text style={styles.fieldLabel}>비밀번호</Text>
                          <TextInput
                            style={[
                              styles.input,
                              {
                                flex: 0,
                                width: '100%',
                                marginBottom: 18,
                                backgroundColor: '#f9f9f9',
                                borderRadius: 8,
                                paddingHorizontal: 12
                              }
                            ]}
                            placeholder="비밀번호를 입력하세요 (6자 이상)"
                            placeholderTextColor="#999"
                            secureTextEntry
                            value={signupPw}
                            onChangeText={setSignupPw}
                          />

                          {signupError ? (
                            <Text style={{ color: '#EA4335', fontSize: 13, marginBottom: 14 }}>{signupError}</Text>
                          ) : null}

                          <TouchableOpacity
                            style={[styles.genBtn, { backgroundColor: '#34A853', marginBottom: 12 }]}
                            disabled={signupBusy}
                            onPress={handleSignup}
                          >
                            <Text style={styles.genBtnText}>
                              {signupBusy ? '신청 처리 중...' : '신규 계정 등록 신청'}
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={{
                              backgroundColor: '#eef2f6',
                              padding: 13,
                              borderRadius: 8,
                              alignItems: 'center',
                              borderWidth: 1,
                              borderColor: '#d2e3fc'
                            }}
                            onPress={() => {
                              setIsSignupScreen(false);
                              setIsLoginModal(true);
                            }}
                          >
                            <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                              ← 로그인 화면으로 돌아가기
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </ScrollView>
                    </View>
                  </SafeAreaView>
                </Modal>
              )}
            </SafeAreaView>
          </TournamentContext.Provider>
        </AuthContext.Provider>
      </TranslationContext.Provider>
    </SafeAreaProvider>
  );
}

// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달 끝까지






// Part 5. 로비 화면 — 다중 대회 선택 및 최고 관리자 권한 관리
// 주요 내용: 진행 중인 대회 목록 실시간 조회 및 최초·재접속 시 서버 강제 최신화, 새 대회 개설/삭제(최고 관리자 전용), 공용 선수 DB 바로가기 버튼(운영자/최고관리자 전용), 최고 관리자 전용 운영자·진행자 ID 즉시 발급 및 기존 가입자 권한 지정/해제/삭제 전용 화면(showAdminManage).

// ==========================================
// 🚀 화면 1: 다중 대회 선택 로비 및 최고 관리자 권한 관리
// ==========================================
function TournamentSelectScreen({ openManual, openGlobalPlayerDb }) {
  const { t, toggleLocale } = useContext(TranslationContext);
  const { user, userName, role, isAdmin, isSuperAdmin, isScorer, setActiveTourneyId, openLoginModal, logout } =
    useContext(AuthContext);
  const { globalPlayers } = useContext(TournamentContext);

  const [tournaments, setTournaments] = useState([]);
  const [newTourneyName, setNewTourneyName] = useState('');
  const [creatingTourney, setCreatingTourney] = useState(false);

  // 최고 관리자 전용: 운영자·진행자 ID 권한 관리 화면 전환 상태
  const [showAdminManage, setShowAdminManage] = useState(false);
  const [userRolesList, setUserRolesList] = useState([]);
  const [newOpEmail, setNewOpEmail] = useState('');
  const [newOpPw, setNewOpPw] = useState('');
  const [newOpMemo, setNewOpMemo] = useState('');
  const [newOpRole, setNewOpRole] = useState('admin'); // 'admin' | 'scorer'
  const [opCreating, setOpCreating] = useState(false);

  // 서버 직통 최신 대회 목록 강제 동기화 함수
  const syncTournamentsFromServer = useCallback(async () => {
    try {
      await enableNetwork(db).catch(() => {});
      const snapshot = await getDocsFromServer(collection(db, 'tournaments'));
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setTournaments(list);
    } catch (err) {
      console.warn('Tournaments server sync fallback:', err?.message || err);
    }
  }, []);

  // 실시간 진행 중 대회 목록 구독 및 최초·재접속 시 서버 최신화
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'tournaments'), (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setTournaments(list);
    });

    syncTournamentsFromServer();
    if (typeof auth.authStateReady === 'function') {
      auth
        .authStateReady()
        .then(() => syncTournamentsFromServer())
        .catch(() => {});
    }

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncTournamentsFromServer();
      }
    };
    const handleRevisit = () => {
      syncTournamentsFromServer();
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pageshow', handleRevisit);
      window.addEventListener('focus', handleRevisit);
      window.addEventListener('online', handleRevisit);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibility);
      }
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncTournamentsFromServer();
      }
    });

    return () => {
      unsub();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('pageshow', handleRevisit);
        window.removeEventListener('focus', handleRevisit);
        window.removeEventListener('online', handleRevisit);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibility);
        }
      }
      if (appStateSub && typeof appStateSub.remove === 'function') {
        appStateSub.remove();
      }
    };
  }, [user?.uid, syncTournamentsFromServer]);

  // 최고 관리자 권한 관리 화면 열릴 때 전체 사용자/운영자/진행자 목록 서버 동기화 + 실시간 구독
  useEffect(() => {
    if (!isSuperAdmin || !showAdminManage) return;

    const sortRoles = (list) => {
      const order = { superadmin: 0, admin: 1, scorer: 2, guest: 3 };
      return [...list].sort((a, b) => (order[a.role] ?? 4) - (order[b.role] ?? 4));
    };

    getDocsFromServer(collection(db, 'userRoles'))
      .then((snap) => {
        const list = [];
        snap.forEach((docSnap) => {
          list.push({ id: docSnap.id, ...docSnap.data() });
        });
        setUserRolesList(sortRoles(list));
      })
      .catch(() => {});

    const unsub = onSnapshot(collection(db, 'userRoles'), (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      setUserRolesList(sortRoles(list));
    });

    return () => unsub();
  }, [isSuperAdmin, showAdminManage]);

  const handleCreateTournament = async () => {
    if (!isSuperAdmin || creatingTourney) return;
    const trimmed = newTourneyName.trim();
    if (!trimmed) {
      showNotice('입력 필요', '개설할 대회명을 입력해주세요. (예: 제15회 회장기 탁구대회)');
      return;
    }
    setCreatingTourney(true);
    try {
      await enableNetwork(db).catch(() => {});
      const now = Date.now();
      const payload = {
        name: trimmed,
        createdAt: now,
        createdBy: user?.email || '',
        leagueSessions: createDefaultLeagueSessions(),
        tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions(t)),
        rankingSystem: 'points',
        savedTemplates: []
      };
      const docRef = await addDoc(collection(db, 'tournaments'), payload);
      setNewTourneyName('');
      setTournaments((prev) => {
        if (prev.some((item) => item.id === docRef.id)) return prev;
        return [{ id: docRef.id, ...payload }, ...prev];
      });
      await syncTournamentsFromServer();
      showNotice('개설 완료', `'${trimmed}' 대회가 개설되었습니다.`);
    } catch (e) {
      console.error('Create tournament error:', e);
      showNotice('대회 개설 오류', e?.message || '대회 생성에 실패했습니다. 네트워크 상태를 확인해주세요.');
    } finally {
      setCreatingTourney(false);
    }
  };

  const handleDeleteTournament = (item) => {
    if (!isSuperAdmin) return;
    const doDelete = async () => {
      try {
        const bracketsSnap = await getDocs(collection(db, 'tournaments', item.id, 'brackets')).catch(() => null);
        if (bracketsSnap && !bracketsSnap.empty) {
          await Promise.all(
            bracketsSnap.docs.map((bDoc) =>
              deleteDoc(doc(db, 'tournaments', item.id, 'brackets', bDoc.id)).catch(() => {})
            )
          );
        }
        await deleteDoc(doc(db, 'tournaments', item.id));
        setTournaments((prev) => prev.filter((tItem) => tItem.id !== item.id));
      } catch (e) {
        showNotice('오류', '대회 삭제에 실패했습니다.');
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`'${item.name}' 대회를 정말 삭제하시겠습니까?\n(모든 경기 기록이 영구 삭제되며, 공용 선수 DB는 유지됩니다.)`)) {
        doDelete();
      }
    } else {
      Alert.alert('대회 삭제', `'${item.name}' 대회를 정말 삭제하시겠습니까?\n(공용 선수 DB는 유지됩니다.)`, [
        { text: '취소', style: 'cancel' },
        { text: '삭제', style: 'destructive', onPress: doDelete }
      ]);
    }
  };

  // 최고 관리자: 새 운영자 또는 진행자 계정 즉시 생성 및 권한 부여
  const handleCreateOperatorAccount = async () => {
    if (!isSuperAdmin || opCreating) return;
    const email = newOpEmail.trim();
    if (!email || newOpPw.length < 6) {
      showNotice('입력 오류', '운영자/진행자 이메일과 6자 이상의 초기 비밀번호를 입력해주세요.');
      return;
    }
    setOpCreating(true);
    try {
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, newOpPw);
      await setDoc(
        doc(db, 'userRoles', cred.user.uid),
        {
          email,
          memo: newOpMemo.trim() || (newOpRole === 'scorer' ? '현장 진행자' : '대회 운영자'),
          role: newOpRole,
          createdBy: user?.email || '',
          createdAt: serverTimestamp()
        },
        { merge: true }
      );
      await signOut(secondaryAuth);
      setNewOpEmail('');
      setNewOpPw('');
      setNewOpMemo('');
      const roleLabel = newOpRole === 'scorer' ? '진행자(점수/승자 입력 전용)' : '운영자(전체 경기 운영)';
      showNotice('발급 완료', `[${email}] 계정이 생성되고 '${roleLabel}' 권한이 부여되었습니다.`);
    } catch (e) {
      showNotice('계정 생성 오류', e?.message || '운영자 계정 생성에 실패했습니다.');
    } finally {
      setOpCreating(false);
    }
  };

  const handleSetUserRole = async (targetUser, nextRole) => {
    if (!isSuperAdmin || !targetUser?.id) return;
    if ((targetUser.email || '').toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) return;
    try {
      await setDoc(
        doc(db, 'userRoles', targetUser.id),
        {
          role: nextRole,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } catch (e) {
      showNotice('오류', '권한 변경에 실패했습니다.');
    }
  };

  // 최고 관리자: 운영자·진행자·가입 신청자 계정 목록에서 영구 삭제
  const handleDeleteUserAccount = (targetUser) => {
    if (!isSuperAdmin || !targetUser?.id) return;
    if ((targetUser.email || '').toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) return;
    const displayLabel = targetUser.name
      ? `${targetUser.name} (${targetUser.email || targetUser.id})`
      : targetUser.email || targetUser.id;

    const doDeleteUser = async () => {
      try {
        await deleteDoc(doc(db, 'userRoles', targetUser.id));
        showNotice('삭제 완료', `[${displayLabel}] 계정의 권한 및 목록이 삭제되었습니다.`);
      } catch (e) {
        showNotice('오류', '계정 삭제에 실패했습니다.');
      }
    };

    if (Platform.OS === 'web') {
      if (
        window.confirm(
          `[${displayLabel}] 계정을 정말 삭제하시겠습니까?\n삭제 시 모든 운영자·진행자 권한이 즉시 회수됩니다.`
        )
      ) {
        doDeleteUser();
      }
    } else {
      Alert.alert(
        '계정 삭제',
        `[${displayLabel}] 계정을 정말 삭제하시겠습니까?\n삭제 시 모든 운영자·진행자 권한이 즉시 회수됩니다.`,
        [
          { text: '취소', style: 'cancel' },
          { text: '삭제', style: 'destructive', onPress: doDeleteUser }
        ]
      );
    }
  };

  // 최고 관리자 전용: 운영자·진행자 관리 전체 화면 (웹 모달 이슈 없이 즉시 전환)
  if (isSuperAdmin && showAdminManage) {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setShowAdminManage(false)}>
            <Text style={styles.backBtn}>{t('backToTournaments')}</Text>
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: '#D93025', flexShrink: 1 }]} numberOfLines={1}>
            👑 운영자 · 진행자 계정 및 권한 관리
          </Text>
          <View style={{ width: 60 }} />
        </View>

        <ScrollView
          contentContainerStyle={{ padding: 18, paddingBottom: 100, maxWidth: 680, width: '100%', alignSelf: 'center' }}
          keyboardShouldPersistTaps="always"
        >
          <View
            style={{
              backgroundColor: '#fff5f5',
              padding: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: '#f5c2c7',
              marginBottom: 16
            }}
          >
            <Text style={{ fontSize: 12, color: '#444', lineHeight: 19 }}>
              • <Text style={{ fontWeight: 'bold', color: '#188038' }}>운영자</Text>: 선수 DB, 조 편성, 대진표 생성/초기화, 점수 입력 등 모든 권한{'\n'}
              • <Text style={{ fontWeight: 'bold', color: '#E37400' }}>진행자</Text>: 선수 DB·조 편성 제외, 리그 점수 및 토너먼트 승자 입력·수정만 가능
            </Text>
          </View>

          {/* 1. 새 운영자·진행자 ID 즉시 발급 */}
          <View style={styles.cardBox}>
            <Text style={{ fontWeight: 'bold', fontSize: 15, marginBottom: 10, color: '#222' }}>
              1. 새 운영자 · 진행자 ID 즉시 발급
            </Text>

            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              <TouchableOpacity
                onPress={() => setNewOpRole('admin')}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: 8,
                  alignItems: 'center',
                  backgroundColor: newOpRole === 'admin' ? '#188038' : '#f1f3f4',
                  borderWidth: 1,
                  borderColor: newOpRole === 'admin' ? '#188038' : '#ccc'
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: newOpRole === 'admin' ? '#fff' : '#444' }}>
                  🛡️ 운영자 권한
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setNewOpRole('scorer')}
                style={{
                  flex: 1,
                  paddingVertical: 10,
                  borderRadius: 8,
                  alignItems: 'center',
                  backgroundColor: newOpRole === 'scorer' ? '#E37400' : '#f1f3f4',
                  borderWidth: 1,
                  borderColor: newOpRole === 'scorer' ? '#E37400' : '#ccc'
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 'bold', color: newOpRole === 'scorer' ? '#fff' : '#444' }}>
                  ✍️ 진행자 권한
                </Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={[styles.input, { flex: 0, backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 8 }]}
              placeholder="이메일 (예: staff1@pingpong.com)"
              placeholderTextColor="#999"
              autoCapitalize="none"
              keyboardType="email-address"
              value={newOpEmail}
              onChangeText={setNewOpEmail}
            />
            <TextInput
              style={[styles.input, { flex: 0, backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 8 }]}
              placeholder="초기 비밀번호 (6자 이상)"
              placeholderTextColor="#999"
              secureTextEntry
              value={newOpPw}
              onChangeText={setNewOpPw}
            />
            <TextInput
              style={[styles.input, { flex: 0, backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 12 }]}
              placeholder="소속/이름 메모 (예: 경기부 진행자)"
              placeholderTextColor="#999"
              value={newOpMemo}
              onChangeText={setNewOpMemo}
            />
            <TouchableOpacity
              style={[styles.genBtn, { backgroundColor: newOpRole === 'scorer' ? '#E37400' : '#188038', padding: 13 }]}
              disabled={opCreating}
              onPress={handleCreateOperatorAccount}
            >
              <Text style={[styles.genBtnText, { fontSize: 14 }]}>
                {opCreating
                  ? '계정 생성 중...'
                  : newOpRole === 'scorer'
                  ? '진행자 ID 생성 및 권한 부여'
                  : '운영자 ID 생성 및 권한 부여'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* 2. 등록된 사용자 권한 관리 */}
          <View style={styles.cardBox}>
            <Text style={{ fontWeight: 'bold', fontSize: 15, marginBottom: 10, color: '#222' }}>
              2. 등록된 사용자 권한 관리 ({userRolesList.length}명)
            </Text>

            {userRolesList.length === 0 ? (
              <Text style={{ textAlign: 'center', color: '#888', paddingVertical: 20 }}>
                등록된 사용자 계정이 없습니다.
              </Text>
            ) : (
              userRolesList.map((u) => {
                const isThisSuper =
                  (u.email || '').toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() || u.role === 'superadmin';
                const isThisAdmin = u.role === 'admin';
                const isThisScorer = u.role === 'scorer';
                const roleTitle = isThisSuper
                  ? '👑 최고 관리자'
                  : isThisAdmin
                  ? '🛡️ 운영자'
                  : isThisScorer
                  ? '✍️ 진행자'
                  : '👀 일반 사용자 (권한 승인 대기)';
                const roleColor = isThisSuper
                  ? '#D93025'
                  : isThisAdmin
                  ? '#188038'
                  : isThisScorer
                  ? '#E37400'
                  : '#777';

                return (
                  <View
                    key={u.id}
                    style={{
                      paddingVertical: 12,
                      paddingHorizontal: 8,
                      borderBottomWidth: 1,
                      borderColor: '#eee'
                    }}
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 6
                      }}
                    >
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#222' }}>
                          {u.name ? `${u.name} (${u.email || u.id})` : u.email || u.id}
                        </Text>
                        <Text style={{ fontSize: 12, color: roleColor, fontWeight: 'bold', marginTop: 2 }}>
                          {roleTitle} {u.memo ? `· ${u.memo}` : ''}
                        </Text>
                      </View>
                      {!isThisSuper && (
                        <TouchableOpacity
                          onPress={() => handleDeleteUserAccount(u)}
                          style={{
                            paddingVertical: 6,
                            paddingHorizontal: 10,
                            borderRadius: 6,
                            backgroundColor: '#fff5f5',
                            borderWidth: 1,
                            borderColor: '#f5c2c7'
                          }}
                        >
                          <Text style={{ color: '#D93025', fontSize: 12, fontWeight: 'bold' }}>계정 삭제</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {!isThisSuper && (
                      <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'admin')}
                          style={{
                            flex: 1,
                            paddingVertical: 8,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isThisAdmin ? '#188038' : '#f1f3f4'
                          }}
                        >
                          <Text style={{ color: isThisAdmin ? '#fff' : '#333', fontSize: 12, fontWeight: 'bold' }}>
                            운영자
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'scorer')}
                          style={{
                            flex: 1,
                            paddingVertical: 8,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isThisScorer ? '#E37400' : '#f1f3f4'
                          }}
                        >
                          <Text style={{ color: isThisScorer ? '#fff' : '#333', fontSize: 12, fontWeight: 'bold' }}>
                            진행자
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'guest')}
                          style={{
                            flex: 1,
                            paddingVertical: 8,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: !isThisAdmin && !isThisScorer ? '#5F6368' : '#f1f3f4'
                          }}
                        >
                          <Text
                            style={{
                              color: !isThisAdmin && !isThisScorer ? '#fff' : '#333',
                              fontSize: 12,
                              fontWeight: 'bold'
                            }}
                          >
                            일반(해제)
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </View>
    );
  }

  const roleBadgeLabel = isSuperAdmin
    ? '👑 최고 관리자'
    : isAdmin
    ? '🛡️ 대회 운영자'
    : isScorer
    ? '✍️ 경기 진행자'
    : '👀 일반 관전자 (조회 전용)';

  const roleBadgeColor = isSuperAdmin
    ? '#D93025'
    : isAdmin
    ? '#188038'
    : isScorer
    ? '#E37400'
    : '#5F6368';

  return (
    <View style={styles.screenContainer}>
      <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
        <TouchableOpacity style={styles.langSwitchBtnInline} onPress={toggleLocale}>
          <Text style={styles.langSwitchText}>{t('langSwitch')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">
          🏓 {t('appName')}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {user ? (
            <TouchableOpacity
              onPress={logout}
              style={{
                paddingVertical: 5,
                paddingHorizontal: 10,
                backgroundColor: '#f1f3f4',
                borderRadius: 15,
                borderWidth: 1,
                borderColor: '#ddd'
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#444' }}>로그아웃</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={openLoginModal}
              style={{
                paddingVertical: 5,
                paddingHorizontal: 10,
                backgroundColor: '#eef2f6',
                borderRadius: 15,
                borderWidth: 1,
                borderColor: '#1A73E8'
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>🔐 운영자 로그인</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="always">
        {/* 현재 접속 권한 상태 배지 바 */}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: '#fff',
            padding: 12,
            borderRadius: 12,
            marginBottom: 18,
            borderWidth: 1,
            borderColor: '#e0e0e0',
            flexWrap: 'wrap',
            gap: 8
          }}
        >
          <View style={{ flexShrink: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: roleBadgeColor }}>{roleBadgeLabel}</Text>
            {user?.email ? (
              <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                {userName ? `${userName} (${user.email})` : user.email}
              </Text>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {isSuperAdmin && (
              <TouchableOpacity
                onPress={() => setShowAdminManage(true)}
                style={{
                  backgroundColor: '#D93025',
                  paddingVertical: 7,
                  paddingHorizontal: 12,
                  borderRadius: 8
                }}
              >
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>👑 운영자·진행자 관리</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={openManual}
              style={{
                backgroundColor: '#f1f3f4',
                paddingVertical: 7,
                paddingHorizontal: 12,
                borderRadius: 8
              }}
            >
              <Text style={{ color: '#333', fontSize: 12, fontWeight: 'bold' }}>📖 사용법</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* 운영자/최고관리자 전용: 전체 대회 공용 선수 관리 DB 바로가기 */}
        {isAdmin && (
          <TouchableOpacity
            onPress={openGlobalPlayerDb}
            style={{
              backgroundColor: '#1A73E8',
              padding: 16,
              borderRadius: 14,
              marginBottom: 20,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              elevation: 2
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#fff', marginBottom: 4 }}>
                👥 전체 대회 공용 선수 관리 DB
              </Text>
              <Text style={{ fontSize: 12, color: '#e8f0fe' }}>
                현재 등록된 공용 선수: {globalPlayers.length}명 (개설되는 모든 대회에서 공통 사용)
              </Text>
            </View>
            <Text style={{ fontSize: 18, color: '#fff', fontWeight: 'bold', marginLeft: 10 }}>관리 →</Text>
          </TouchableOpacity>
        )}

        {/* 최고 관리자 전용: 새 대회 생성 카드 */}
        {isSuperAdmin && (
          <View
            style={{
              backgroundColor: '#fff',
              padding: 16,
              borderRadius: 14,
              marginBottom: 20,
              borderWidth: 1.5,
              borderColor: '#1A73E8'
            }}
          >
            <Text style={[styles.sectionTitle, { color: '#1A73E8', marginBottom: 10 }]}>
              ➕ 새 탁구 대회 개설 (최고 관리자 전용)
            </Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TextInput
                style={[styles.input, { backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12 }]}
                placeholder="대회명 입력 (예: 제15회 회장기 탁구대회)"
                placeholderTextColor="#999"
                value={newTourneyName}
                onChangeText={setNewTourneyName}
                onSubmitEditing={handleCreateTournament}
                maxLength={40}
              />
              <TouchableOpacity
                style={[styles.addBtn, { backgroundColor: '#1A73E8', paddingHorizontal: 18 }]}
                disabled={creatingTourney}
                onPress={handleCreateTournament}
              >
                <Text style={styles.addBtnText}>{creatingTourney ? '...' : '개설'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* 진행 중인 대회 목록 */}
        <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>
          🏆 진행 중인 대회 목록 ({tournaments.length}개)
        </Text>

        {tournaments.length === 0 ? (
          <View
            style={{
              backgroundColor: '#fff',
              padding: 35,
              borderRadius: 14,
              alignItems: 'center',
              borderWidth: 1,
              borderColor: '#eee'
            }}
          >
            <Text style={{ fontSize: 36, marginBottom: 10 }}>🏓</Text>
            <Text style={{ fontSize: 15, color: '#666', fontWeight: 'bold', textAlign: 'center' }}>
              현재 개설된 대회가 없습니다.
            </Text>
            <Text style={{ fontSize: 13, color: '#999', marginTop: 6, textAlign: 'center' }}>
              최고 관리자가 새 대회를 개설하면 이곳에 실시간으로 표시됩니다.
            </Text>
          </View>
        ) : (
          tournaments.map((item) => {
            const leagueCount = Array.isArray(item.leagueSessions) ? item.leagueSessions.length : 0;
            return (
              <View
                key={item.id}
                style={{
                  backgroundColor: '#fff',
                  borderRadius: 14,
                  marginBottom: 12,
                  borderWidth: 1,
                  borderColor: '#e0e0e0',
                  flexDirection: 'row',
                  alignItems: 'center',
                  overflow: 'hidden',
                  elevation: 2
                }}
              >
                <TouchableOpacity
                  style={{ flex: 1, padding: 18 }}
                  onPress={() => setActiveTourneyId(item.id)}
                >
                  <Text style={{ fontSize: 17, fontWeight: 'bold', color: '#222', marginBottom: 6 }}>
                    {item.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: '#666' }}>
                    공용 선수 DB {globalPlayers.length}명 연동 · 리그 {leagueCount}개 조 운영 중
                  </Text>
                </TouchableOpacity>
                {isSuperAdmin && (
                  <TouchableOpacity
                    onPress={() => handleDeleteTournament(item)}
                    style={{
                      paddingHorizontal: 16,
                      paddingVertical: 22,
                      backgroundColor: '#fff5f5',
                      borderLeftWidth: 1,
                      borderColor: '#eee'
                    }}
                  >
                    <Text style={{ color: '#EA4335', fontWeight: 'bold', fontSize: 13 }}>삭제</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

// Part 5. 로비 화면 — 다중 대회 선택 및 최고 관리자 권한 관리 끝까지







// Part 6. 대회 내부 라우터, 홈 대시보드 및 사용 설명서
// 주요 내용: 대회 입장 후 화면 전환 라우터(MainAppRouter) 대회 메인 대시보드 및 권한·잠금 상태 배너 표시(HomeScreen) 4개 섹션으로 구성된 앱 사용 설명서(ManualScreen)



// ==========================================
// 🚀 화면 2: 선택된 대회 내부 라우터 및 대시보드
// ==========================================
function MainAppRouter() {
  const [currentScreen, setCurrentScreen] = useState('Home');
  const { isAdmin } = useContext(AuthContext);

  useEffect(() => {
    if (!isAdmin && currentScreen === 'PlayerManager') {
      setCurrentScreen('Home');
    }
  }, [isAdmin, currentScreen]);

  return (
    <>
      {currentScreen === 'Home' && <HomeScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'PlayerManager' && isAdmin && <PlayerManagerScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'League' && <LeagueScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'Tournament' && <TournamentScreen setScreen={setCurrentScreen} />}
      {currentScreen === 'Manual' && <ManualScreen setScreen={setCurrentScreen} />}
    </>
  );
}

function HomeScreen({ setScreen }) {
  const { t, locale, toggleLocale } = useContext(TranslationContext);
  const { user, userName, role, isAdmin, isScorer, setActiveTourneyId, openLoginModal, logout } = useContext(AuthContext);
  const { tourneyName, leagueSessions = [], tourneySessions = [] } = useContext(TournamentContext);

  const cleanUserName =
    userName && !['최고관리자', '운영자', '진행자'].includes(userName.trim()) ? userName.trim() : '';
  const displayIdentity = cleanUserName ? `${cleanUserName} · ${user?.email}` : user?.email || '';

  const lockedLeagueCount = useMemo(
    () => leagueSessions.filter((s) => Boolean(s?.isLocked)).length,
    [leagueSessions]
  );
  const lockedTourneyCount = useMemo(
    () => tourneySessions.filter((s) => Boolean(s?.isLocked)).length,
    [tourneySessions]
  );
  const hasAnyLocked = lockedLeagueCount > 0 || lockedTourneyCount > 0;

  return (
    <View style={styles.screenContainer}>
      <View style={styles.topAuthHeader}>
        <View style={styles.headerActionGroup}>
          <TouchableOpacity style={styles.headerActionBtn} onPress={() => setActiveTourneyId(null)}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>{t('backToTournaments')}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.headerActionGroup}>
          {!user ? (
            <TouchableOpacity style={styles.headerActionBtn} onPress={openLoginModal}>
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>🔐 운영자 · 진행자 로그인</Text>
            </TouchableOpacity>
          ) : (
            <>
              <View
                style={[
                  styles.adminInfoBadge,
                  {
                    backgroundColor:
                      role === 'superadmin'
                        ? '#FFF8E1'
                        : role === 'admin'
                        ? '#EAF3DE'
                        : role === 'scorer'
                        ? '#E0F2F1'
                        : '#f0f0f0',
                    borderColor:
                      role === 'superadmin'
                        ? '#FBC02D'
                        : role === 'admin'
                        ? '#81C784'
                        : role === 'scorer'
                        ? '#4DB6AC'
                        : '#ccc'
                  }
                ]}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={{
                    fontWeight: 'bold',
                    fontSize: 12,
                    flexShrink: 1,
                    color:
                      role === 'superadmin'
                        ? '#F57F17'
                        : role === 'admin'
                        ? '#2E7D32'
                        : role === 'scorer'
                        ? '#00695C'
                        : '#666'
                  }}
                >
                  {role === 'superadmin'
                    ? `👑 최고관리자 · ${displayIdentity}`
                    : role === 'admin'
                    ? `👨‍💻 운영자 · ${displayIdentity}`
                    : role === 'scorer'
                    ? `📝 진행자 · ${displayIdentity}`
                    : `👀 승인대기 · ${displayIdentity}`}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.headerActionBtn, { backgroundColor: '#fdeeea', borderColor: '#f5c6cb' }]}
                onPress={logout}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#EA4335' }}>로그아웃</Text>
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity style={styles.headerActionBtn} onPress={toggleLocale}>
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>🌐 {t('langSwitch')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.homeContainer}>
        <Text style={styles.mainLogo}>🏓</Text>
        <Text style={[styles.mainTitle, { marginBottom: 12, textAlign: 'center' }]}>[{tourneyName}]</Text>

        <View
          style={{
            paddingVertical: 6,
            paddingHorizontal: 14,
            borderRadius: 20,
            backgroundColor: isAdmin ? '#EAF3DE' : isScorer ? '#E0F2F1' : '#FFF3E0',
            borderWidth: 1,
            borderColor: isAdmin ? '#81C784' : isScorer ? '#4DB6AC' : '#FFB74D',
            marginBottom: hasAnyLocked ? 10 : 28
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: 'bold',
              color: isAdmin ? '#2E7D32' : isScorer ? '#00695C' : '#E65100'
            }}
          >
            {role === 'superadmin'
              ? t('superAdminBanner')
              : isAdmin
              ? t('adminBanner')
              : isScorer
              ? t('scorerBanner')
              : t('spectatorBanner')}
          </Text>
        </View>

        {hasAnyLocked && (
          <View style={styles.dashboardLockSummaryPill}>
            <Text style={styles.dashboardLockSummaryText}>
              {locale === 'en'
                ? `🔒 Bracket Lock Active (League: ${lockedLeagueCount} · Tournament: ${lockedTourneyCount})`
                : `🔒 대진표 잠금 보호 중 (예선 리그 ${lockedLeagueCount}조 · 본선 토너먼트 ${lockedTourneyCount}부)`}
            </Text>
          </View>
        )}

        <View style={{ width: '100%', maxWidth: 480, marginBottom: 25 }}>
          {isAdmin && (
            <TouchableOpacity style={styles.menuBtn} onPress={() => setScreen('PlayerManager')}>
              <Text style={styles.menuBtnText}>{t('playerDbBtn')}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={[styles.menuBtn, { backgroundColor: '#1A73E8' }]} onPress={() => setScreen('League')}>
            <Text style={styles.menuBtnText}>
              {isAdmin ? t('leagueBtn') : isScorer ? t('leagueScoreBtn') : t('leagueSpectateBtn')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.menuBtn, { backgroundColor: '#FBBC04' }]}
            onPress={() => setScreen('Tournament')}
          >
            <Text style={styles.menuBtnText}>
              {isAdmin ? t('tournamentBtn') : isScorer ? t('tournamentScoreBtn') : t('tournamentSpectateBtn')}
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={[styles.manualMenuBtn, { maxWidth: 480 }]} onPress={() => setScreen('Manual')}>
          <Text style={styles.manualMenuBtnText}>{t('manualBtn')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

// ==========================================
// 📖 사용 설명서 화면
// ==========================================
function ManualScreen({ setScreen }) {
  const { t, locale } = useContext(TranslationContext);
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('manualTitle')}</Text>
        <View style={{ width: 50 }} />
      </View>
      <ScrollView contentContainerStyle={styles.manualContent} showsVerticalScrollIndicator={false}>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec1Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS1B1Title')}</Text> {t('manualS1B1Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS1B2Title')}</Text> {t('manualS1B2Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS1B3Title')}</Text> {t('manualS1B3Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec2Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS2B0Title')}</Text> {t('manualS2B0Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS2B1Title')}</Text> {t('manualS2B1Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS2B2Title')}</Text> {t('manualS2B2Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS2B3Title')}</Text> {t('manualS2B3Desc')}
            </Text>
          </View>
        </View>
        <View style={styles.manualSection}>
          <Text style={styles.manualSectionTitle}>{t('manualSec3Title')}</Text>
          <View style={styles.manualBox}>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS3B1Title')}</Text> {t('manualS3B1Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS3B2Title')}</Text> {t('manualS3B2Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS3B3Title')}</Text> {t('manualS3B3Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS3B4Title')}</Text> {t('manualS3B4Desc')}
            </Text>
          </View>
        </View>

        <View style={styles.manualSection}>
          <Text style={[styles.manualSectionTitle, { color: '#EA4335', borderColor: '#EA4335' }]}>
            {t('manualSec4Title')}
          </Text>
          <View style={[styles.manualBox, { borderColor: '#fdeeea', backgroundColor: '#fffcfb' }]}>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS4B1Title')}</Text> {t('manualS4B1Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={[styles.boldText, { color: '#EA4335' }]}>{t('manualS4B2Title')}</Text>{' '}
              {t('manualS4B2Desc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={[styles.boldText, { color: '#00695C' }]}>{t('manualS4ScorerTitle')}</Text>{' '}
              {t('manualS4ScorerDesc')}
            </Text>
            <Text style={styles.manualText}>
- <Text style={styles.boldText}>{t('manualS4B3Title')}</Text> {t('manualS4B3Desc')}
            </Text>
            <Text style={styles.manualText}>
-{' '}
              <Text style={[styles.boldText, { color: '#B91C1C' }]}>
                {locale === 'en'
                  ? '[Bracket Lock & Permanent Preservation]'
                  : '[대진표 잠금 보호 및 영구 보존]'}
              </Text>{' '}
              {locale === 'en'
                ? 'Admins can lock completed League or Tournament brackets to prevent accidental score changes, resets, or seed edits, saving a permanent snapshot.'
                : '운영자는 리그전(조별) 및 토너먼트(부서별) 대진표를 잠금 설정하여 실수로 인한 점수 수정·초기화·재편성을 원천 차단하고 대진 기록을 영구 보존할 수 있습니다.'}
            </Text>
          </View>
        </View>

        <View style={{ marginTop: 20, alignItems: 'center', paddingBottom: 20 }}>
          <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
            {locale === 'en'
              ? 'Created by: Gyuam TT Club Cheongmasanseong, Buyeo-gun, South Korea'
              : '만든이: 대한민국 충청남도 부여군 규암탁구동호회 청마산성'}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

// Part 6. 대회 내부 라우터, 홈 대시보드 및 사용 설명서 끝까지






// Part 7. 공용 선수 관리 DB 화면 (PlayerManagerScreen)
// 주요 내용: 전체 대회 공용 선수 및 클럽 관리, 클럽별 탭 필터링 및 검색, 다중 구분자(쉼표·세미콜론·탭·공백·줄바꿈) 지원 명단 일괄 추가, 웹 클립보드 복사 및 모바일 공유 내보내기, 선수 이름·부수 오타 수정 시 현재 열려 있는 대회의 리그·토너먼트 대진표 및 명단 실시간 자동 반영(Firestore 중첩 배열 안전 직렬화 포함).

// ==========================================
// 👥 화면 3: 전체 대회 공용 선수 관리 DB
// ==========================================
function PlayerManagerScreen({ setScreen, backLabel }) {
  const { t } = useContext(TranslationContext);
  const { isAdmin, activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    updatePlayers,
    refreshGlobalPlayers,
    leagueSessions,
    updateLeagueSessions,
    tourneySessions,
    updateTourneySessions
  } = useContext(TournamentContext);

  useEffect(() => {
    if (typeof refreshGlobalPlayers === 'function') {
      refreshGlobalPlayers();
    }
  }, [refreshGlobalPlayers]);

  const [selectedClub, setSelectedClub] = useState('ALL');
  const [customClubTabs, setCustomClubTabs] = useState([]);
  const [newPlayerName, setNewPlayerName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // 새 클럽 추가 모달
  const [showAddClubModal, setShowAddClubModal] = useState(false);
  const [newClubInput, setNewClubInput] = useState('');

  // 명단 일괄 추가 모달
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteText, setPasteText] = useState('');

  // 내보내기 모달
  const [showExportModal, setShowExportModal] = useState(false);

  // 선수 정보 수정 모달
  const [editingPlayer, setEditingPlayer] = useState(null);
  const [editNameInput, setEditNameInput] = useState('');
  const [editClubInput, setEditClubInput] = useState('');

  // 정규화된 선수 객체 목록 ({ name, club })
  const normalizedList = useMemo(() => {
    return (globalPlayers || [])
      .map((item) => {
        if (typeof item === 'string') {
          return { name: item.trim(), club: DEFAULT_CLUB_KEY };
        }
        return {
          name: (item?.name || '').trim(),
          club: (item?.club || '').trim() || DEFAULT_CLUB_KEY
        };
      })
      .filter((p) => p.name.length > 0);
  }, [globalPlayers]);

  // 전체 클럽 목록 추출 (기본클럽 + 등록된 클럽 + 임시 생성 탭)
  const clubList = useMemo(() => {
    const set = new Set([DEFAULT_CLUB_KEY, ...customClubTabs]);
    normalizedList.forEach((p) => {
      if (p.club) set.add(p.club);
    });
    const arr = Array.from(set);
    const others = arr.filter((c) => c !== DEFAULT_CLUB_KEY).sort((a, b) => a.localeCompare(b, 'ko'));
    return [DEFAULT_CLUB_KEY, ...others];
  }, [normalizedList, customClubTabs]);

  // 현재 탭 + 검색어 필터링된 선수 목록
  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedList.filter((p) => {
      if (selectedClub !== 'ALL' && p.club !== selectedClub) return false;
      if (!q) return true;
      const clubDisplay = getDisplayClubName(p.club, t).toLowerCase();
      return p.name.toLowerCase().includes(q) || clubDisplay.includes(q);
    });
  }, [normalizedList, selectedClub, searchQuery, t]);

  // 현재 추가 대상 클럽 키
  const targetClubForAdd = selectedClub === 'ALL' ? DEFAULT_CLUB_KEY : selectedClub;
  const targetClubDisplay = getDisplayClubName(targetClubForAdd, t);

  // 선수 이름/부수 오타 수정 시 현재 열려 있는 대회의 리그·토너먼트에도 일괄 반영
  const propagatePlayerRenameToActiveTourney = useCallback(
    (oldName, newName) => {
      if (!activeTourneyId || !oldName || !newName || oldName === newName) return;

      if (Array.isArray(leagueSessions) && leagueSessions.length > 0) {
        let leagueChanged = false;
        const nextLeague = leagueSessions.map((session) => {
          let sessionChanged = false;
          const nextPlayers = (session.players || []).map((p) => {
            if (p === oldName) {
              sessionChanged = true;
              return newName;
            }
            return p;
          });

          const nextMatches = (session.matches || []).map((m) => {
            if (m.p1 === oldName || m.p2 === oldName || m.ref === oldName) {
              sessionChanged = true;
              return {
                ...m,
                p1: m.p1 === oldName ? newName : m.p1,
                p2: m.p2 === oldName ? newName : m.p2,
                ref: m.ref === oldName ? newName : m.ref
              };
            }
            return m;
          });

          let nextTieBreakers = session.tieBreakers;
          if (session.tieBreakers && Object.prototype.hasOwnProperty.call(session.tieBreakers, oldName)) {
            sessionChanged = true;
            nextTieBreakers = { ...session.tieBreakers };
            nextTieBreakers[newName] = nextTieBreakers[oldName];
            delete nextTieBreakers[oldName];
          }

          if (sessionChanged) {
            leagueChanged = true;
            return {
              ...session,
              players: nextPlayers,
              matches: nextMatches,
              tieBreakers: nextTieBreakers
            };
          }
          return session;
        });

        if (leagueChanged) {
          updateLeagueSessions(nextLeague);
        }
      }

      if (Array.isArray(tourneySessions) && tourneySessions.length > 0) {
        let tourneyChanged = false;
        const nextTourney = tourneySessions.map((session) => {
          let sessionChanged = false;

          const nextImported = Array.isArray(session.importedPlayers)
            ? session.importedPlayers.map((p) => {
                if (p === oldName) {
                  sessionChanged = true;
                  return newName;
                }
                return p;
              })
            : session.importedPlayers;

          const nextEntryList = Array.isArray(session.entryList)
            ? session.entryList.map((p) => {
                if (p === oldName) {
                  sessionChanged = true;
                  return newName;
                }
                return p;
              })
            : session.entryList;

          let nextSeeds = session.seeds;
          if (session.seeds && typeof session.seeds === 'object') {
            const updatedSeeds = { ...session.seeds };
            Object.keys(updatedSeeds).forEach((slotKey) => {
              if (updatedSeeds[slotKey] === oldName) {
                updatedSeeds[slotKey] = newName;
                sessionChanged = true;
              }
            });
            nextSeeds = updatedSeeds;
          }

          const currentRounds = deserializeRoundsFromFirestore(session.rounds, session.roundsMap);
          const nextRounds = currentRounds.map((roundArr) =>
            (roundArr || []).map((match) => {
              if (
                match.p1 === oldName ||
                match.p2 === oldName ||
                match.winner === oldName ||
                match.ref === oldName
              ) {
                sessionChanged = true;
                return {
                  ...match,
                  p1: match.p1 === oldName ? newName : match.p1,
                  p2: match.p2 === oldName ? newName : match.p2,
                  winner: match.winner === oldName ? newName : match.winner,
                  ref: match.ref === oldName ? newName : match.ref
                };
              }
              return match;
            })
          );

          if (sessionChanged) {
            tourneyChanged = true;
            return {
              ...session,
              importedPlayers: nextImported,
              entryList: nextEntryList,
              seeds: nextSeeds,
              rounds: nextRounds
            };
          }
          return session;
        });

        if (tourneyChanged) {
          updateTourneySessions(nextTourney);
        }
      }
    },
    [activeTourneyId, leagueSessions, updateLeagueSessions, tourneySessions, updateTourneySessions]
  );

  // 개별 선수 추가
  const handleAddSinglePlayer = () => {
    if (!isAdmin) return;
    const trimmed = newPlayerName.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const norm = normalizeName(trimmed);
    const exists = normalizedList.some((p) => normalizeName(p.name) === norm);
    if (exists) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }
    const updated = [...normalizedList, { name: trimmed, club: targetClubForAdd }];
    updatePlayers(updated);
    setNewPlayerName('');
    setCustomClubTabs((prev) => prev.filter((c) => c !== targetClubForAdd));
  };

  // 새 클럽 탭 생성
  const handleCreateClub = () => {
    const trimmed = newClubInput.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    if (!clubList.includes(trimmed)) {
      setCustomClubTabs((prev) => [...prev, trimmed]);
    }
    setSelectedClub(trimmed);
    setNewClubInput('');
    setShowAddClubModal(false);
    showNotice(t('notice'), t('clubCreateHint'));
  };

  // 클럽 및 소속 선수 일괄 삭제
  const handleDeleteClub = (clubKey) => {
    if (!isAdmin || clubKey === DEFAULT_CLUB_KEY || clubKey === 'ALL') return;
    const members = normalizedList.filter((p) => p.club === clubKey);
    const doRemove = () => {
      const remaining = normalizedList.filter((p) => p.club !== clubKey);
      updatePlayers(remaining);
      setCustomClubTabs((prev) => prev.filter((c) => c !== clubKey));
      setSelectedClub('ALL');
    };

    if (Platform.OS === 'web') {
      if (window.confirm(t('delClubMsg', { club: clubKey, count: members.length }))) {
        doRemove();
      }
    } else {
      Alert.alert(t('delClubTitle'), t('delClubMsg', { club: clubKey, count: members.length }), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doRemove }
      ]);
    }
  };

  // 개별 선수 삭제
  const handleDeletePlayer = (playerObj) => {
    if (!isAdmin) return;
    const updated = normalizedList.filter((p) => normalizeName(p.name) !== normalizeName(playerObj.name));
    updatePlayers(updated);
  };

  // 선수 정보 수정 모달 열기
  const openEditModal = (playerObj) => {
    setEditingPlayer(playerObj);
    setEditNameInput(playerObj.name);
    setEditClubInput(playerObj.club === DEFAULT_CLUB_KEY ? '' : playerObj.club);
  };

  // 선수 정보 수정 저장
  const handleSaveEditedPlayer = () => {
    if (!isAdmin || !editingPlayer) return;
    const trimmedName = editNameInput.trim();
    if (!trimmedName) {
      showNotice(t('notice'), t('enterName'));
      return;
    }
    const targetClub = editClubInput.trim() || DEFAULT_CLUB_KEY;
    const oldNorm = normalizeName(editingPlayer.name);
    const newNorm = normalizeName(trimmedName);

    if (oldNorm !== newNorm && normalizedList.some((p) => normalizeName(p.name) === newNorm)) {
      showNotice(t('notice'), t('alreadyRegistered'));
      return;
    }

    const updated = normalizedList.map((p) =>
      normalizeName(p.name) === oldNorm ? { name: trimmedName, club: targetClub } : p
    );
    updatePlayers(updated);

    if (editingPlayer.name !== trimmedName) {
      propagatePlayerRenameToActiveTourney(editingPlayer.name, trimmedName);
    }

    setEditingPlayer(null);
  };

  // 명단 일괄 추가 파싱 및 반영
  const handleBulkImport = () => {
    if (!isAdmin) return;
    const tokens = pasteText
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      showNotice(t('notice'), t('noPlayerImport'));
      return;
    }

    const existingNorms = new Set(normalizedList.map((p) => normalizeName(p.name)));
    const uniqueNew = [];
    tokens.forEach((tok) => {
      const norm = normalizeName(tok);
      if (norm && !existingNorms.has(norm)) {
        existingNorms.add(norm);
        uniqueNew.push({ name: tok, club: targetClubForAdd });
      }
    });

    if (uniqueNew.length === 0) {
      showNotice(t('notice'), t('noPlayerImport'));
      return;
    }

    const applyBulk = () => {
      updatePlayers([...normalizedList, ...uniqueNew]);
      setCustomClubTabs((prev) => prev.filter((c) => c !== targetClubForAdd));
      setPasteText('');
      setShowPasteModal(false);
    };

    if (Platform.OS === 'web') {
      if (window.confirm(t('importConfirmMsg', { count: uniqueNew.length, club: targetClubDisplay }))) {
        applyBulk();
      }
    } else {
      Alert.alert(
        t('importConfirmTitle'),
        t('importConfirmMsg', { count: uniqueNew.length, club: targetClubDisplay }),
        [
          { text: t('cancel'), style: 'cancel' },
          { text: t('addBtn'), onPress: applyBulk }
        ]
      );
    }
  };

  // 명단 내보내기
  const handleExportPlayers = async (clubFilter) => {
    const list =
      clubFilter === 'ALL'
        ? normalizedList
        : normalizedList.filter((p) => p.club === clubFilter);

    if (list.length === 0) {
      showNotice(t('notice'), t('noPlayersToExport'));
      return;
    }

    const headerLabel =
      clubFilter === 'ALL'
        ? `${t('exportAllPlayers')} (${list.length}명)`
        : `[${getDisplayClubName(clubFilter, t)}] (${list.length}명)`;
    const textBody = `${headerLabel}\n${list.map((p) => p.name).join(', ')}`;

    setShowExportModal(false);

    if (Platform.OS === 'web') {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(textBody);
        } else if (typeof document !== 'undefined') {
          const ta = document.createElement('textarea');
          ta.value = textBody;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        showNotice(t('exportSuccess'), t('exportSuccessMsg'));
      } catch (e) {
        showNotice(t('exportListTitle'), textBody);
      }
    } else {
      try {
        await Share.share({ message: textBody, title: t('exportListTitle') });
      } catch (e) {}
    }
  };

  return (
    <View style={styles.screenContainer}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{backLabel || t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {t('playerManagerTitle')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          <TouchableOpacity
            onPress={() => setShowAddClubModal(true)}
            style={{
              backgroundColor: '#e8f0fe',
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: '#1A73E8'
            }}
          >
            <Text style={{ color: '#1A73E8', fontWeight: 'bold', fontSize: 12 }}>{t('addClubBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setShowExportModal(true)}
            style={{
              backgroundColor: '#f1f3f4',
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: '#ccc'
            }}
          >
            <Text style={{ color: '#333', fontWeight: 'bold', fontSize: 12 }}>{t('export')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 클럽 필터 탭 바 */}
      <View style={{ backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#e0e0e0' }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 10, gap: 8, alignItems: 'center' }}
        >
          <TouchableOpacity
            onPress={() => setSelectedClub('ALL')}
            style={[styles.clubTabChip, selectedClub === 'ALL' && styles.clubTabChipActive]}
          >
            <Text style={[styles.clubTabText, selectedClub === 'ALL' && styles.clubTabTextActive]}>
              {t('all')} ({normalizedList.length})
            </Text>
          </TouchableOpacity>

          {clubList.map((clubKey) => {
            const count = normalizedList.filter((p) => p.club === clubKey).length;
            const active = selectedClub === clubKey;
            return (
              <TouchableOpacity
                key={clubKey}
                onPress={() => setSelectedClub(clubKey)}
                style={[styles.clubTabChip, active && styles.clubTabChipActive]}
              >
                <Text style={[styles.clubTabText, active && styles.clubTabTextActive]}>
                  {getDisplayClubName(clubKey, t)} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* 선수 등록 및 검색 영역 */}
      <View style={{ padding: 14, backgroundColor: '#f8f9fa', borderBottomWidth: 1, borderColor: '#e0e0e0' }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <Text style={{ fontSize: 12, color: '#1A73E8', fontWeight: 'bold', flex: 1 }}>
            {t('addingToClubHint', { club: targetClubDisplay })}
          </Text>
          {selectedClub !== 'ALL' && selectedClub !== DEFAULT_CLUB_KEY && (
            <TouchableOpacity
              onPress={() => handleDeleteClub(selectedClub)}
              style={{
                backgroundColor: '#fff5f5',
                paddingVertical: 4,
                paddingHorizontal: 9,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: '#f5c2c7',
                marginLeft: 8
              }}
            >
              <Text style={{ color: '#D93025', fontSize: 11, fontWeight: 'bold' }}>{t('deleteClubBtn')}</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
          <TextInput
            style={[styles.input, { backgroundColor: '#fff', borderRadius: 8, paddingHorizontal: 12 }]}
            placeholder={t('nameInputPlaceholder')}
            placeholderTextColor="#999"
            value={newPlayerName}
            onChangeText={setNewPlayerName}
            onSubmitEditing={handleAddSinglePlayer}
            maxLength={30}
          />
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: '#1A73E8', paddingHorizontal: 16 }]}
            onPress={handleAddSinglePlayer}
          >
            <Text style={styles.addBtnText}>{t('add')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.addBtn, { backgroundColor: '#34A853', paddingHorizontal: 12 }]}
            onPress={() => {
              setPasteText('');
              setShowPasteModal(true);
            }}
          >
            <Text style={styles.addBtnText}>{t('import')}</Text>
          </TouchableOpacity>
        </View>

        {/* 검색창 + 총 인원 표시 */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: '#fff',
              borderRadius: 8,
              borderWidth: 1,
              borderColor: '#ddd',
              paddingHorizontal: 10
            }}
          >
            <Text style={{ fontSize: 13, marginRight: 6 }}>🔍</Text>
            <TextInput
              style={{ flex: 1, height: 38, fontSize: 13, color: '#222' }}
              placeholder={t('searchPlayerPlaceholder')}
              placeholderTextColor="#999"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Text style={{ fontSize: 12, color: '#1A73E8', fontWeight: 'bold', paddingLeft: 6 }}>
                  {t('clearSearch')}
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#555' }}>
            {t('registeredCount', { count: filteredPlayers.length })}
          </Text>
        </View>
      </View>

      {/* 선수 명단 리스트 */}
      <FlatList
        data={filteredPlayers}
        keyExtractor={(item, idx) => `${item.name}_${idx}`}
        contentContainerStyle={{ padding: 14, paddingBottom: 80 }}
        keyboardShouldPersistTaps="always"
        ListEmptyComponent={
          <View style={{ padding: 40, alignItems: 'center' }}>
            <Text style={{ fontSize: 14, color: '#888', textAlign: 'center' }}>
              {searchQuery.trim()
                ? t('noSearchResults', { query: searchQuery.trim() })
                : t('noPlayersInClub')}
            </Text>
          </View>
        }
        renderItem={({ item, index }) => (
          <View style={styles.playerDbCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: 8 }}>
              <Text style={{ fontSize: 12, color: '#888', width: 28 }}>{index + 1}.</Text>
              <View
                style={{
                  backgroundColor: item.club === DEFAULT_CLUB_KEY ? '#f1f3f4' : '#e8f0fe',
                  paddingVertical: 3,
                  paddingHorizontal: 8,
                  borderRadius: 6,
                  marginRight: 8
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: 'bold',
                    color: item.club === DEFAULT_CLUB_KEY ? '#5f6368' : '#1A73E8'
                  }}
                >
                  {getDisplayClubName(item.club, t)}
                </Text>
              </View>
              <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#222', flexShrink: 1 }}>
                {item.name}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', gap: 6 }}>
              <TouchableOpacity
                onPress={() => openEditModal(item)}
                style={{
                  backgroundColor: '#eef2f6',
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: '#d2e3fc'
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>{t('edit')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleDeletePlayer(item)}
                style={{
                  backgroundColor: '#fff5f5',
                  paddingVertical: 6,
                  paddingHorizontal: 10,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: '#f5c2c7'
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#EA4335' }}>{t('delete')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      />

      {/* 모달 1: 새 클럽 추가 */}
      {showAddClubModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowAddClubModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 22 }]}>
              <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('newClubTitle')}</Text>
              <TextInput
                style={[
                  styles.input,
                  { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 16 }
                ]}
                placeholder={t('clubNamePlaceholder')}
                placeholderTextColor="#999"
                value={newClubInput}
                onChangeText={setNewClubInput}
                onSubmitEditing={handleCreateClub}
                maxLength={25}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={() => setShowAddClubModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={handleCreateClub}
                >
                  <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('addBtn')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 모달 2: 선수 명단 일괄 추가 */}
      {showPasteModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowPasteModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 22, width: '92%', maxWidth: 480 }]}>
              <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 6 }]}>{t('pasteModalTitle')}</Text>
              <Text style={{ fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 12 }}>
                {t('pasteModalDesc')}
              </Text>
              <TextInput
                style={{
                  borderWidth: 1,
                  borderColor: '#ccc',
                  borderRadius: 8,
                  backgroundColor: '#f9f9f9',
                  padding: 12,
                  height: 150,
                  fontSize: 14,
                  textAlignVertical: 'top',
                  marginBottom: 14
                }}
                multiline
                placeholder={t('pastePlaceholder')}
                placeholderTextColor="#999"
                value={pasteText}
                onChangeText={setPasteText}
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={() => setShowPasteModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#34A853', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={handleBulkImport}
                >
                  <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('addBtn')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}

      {/* 모달 3: 내보내기 대상 선택 */}
      {showExportModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowExportModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 22, maxHeight: '80%' }]}>
              <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('exportSelectTitle')}</Text>
              <ScrollView style={{ maxHeight: 320 }}>
                <TouchableOpacity
                  style={styles.exportOptionBtn}
                  onPress={() => handleExportPlayers('ALL')}
                >
                  <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                    📋 {t('exportAllPlayers')} ({normalizedList.length}명)
                  </Text>
                </TouchableOpacity>
                {clubList.map((clubKey) => {
                  const count = normalizedList.filter((p) => p.club === clubKey).length;
                  return (
                    <TouchableOpacity
                      key={clubKey}
                      style={styles.exportOptionBtn}
                      onPress={() => handleExportPlayers(clubKey)}
                    >
                      <Text style={{ fontWeight: 'bold', color: '#333', fontSize: 14 }}>
                        🏷️ {getDisplayClubName(clubKey, t)} ({count}명)
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
              <TouchableOpacity
                style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 12 }}
                onPress={() => setShowExportModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      )}

      {/* 모달 4: 선수 정보(이름·부수·소속 클럽) 수정 */}
      {Boolean(editingPlayer) && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setEditingPlayer(null)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 22 }]}>
              <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 6 }]}>{t('editPlayerTitle')}</Text>
              <Text style={{ fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 14 }}>
                {t('editPlayerDesc')}
              </Text>

              <Text style={styles.fieldLabel}>{t('playerNameLabel')}</Text>
              <TextInput
                style={[
                  styles.input,
                  { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 12 }
                ]}
                placeholder={t('playerNamePlaceholder')}
                placeholderTextColor="#999"
                value={editNameInput}
                onChangeText={setEditNameInput}
                maxLength={30}
              />

              <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
              <TextInput
                style={[
                  styles.input,
                  { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 10 }
                ]}
                placeholder={t('playerClubPlaceholder')}
                placeholderTextColor="#999"
                value={editClubInput}
                onChangeText={setEditClubInput}
                maxLength={25}
              />

              <Text style={{ fontSize: 12, color: '#1A73E8', fontWeight: 'bold', marginBottom: 16 }}>
                {t('previewDisplayName', {
                  club: getDisplayClubName(editClubInput.trim() || DEFAULT_CLUB_KEY, t),
                  name: editNameInput.trim() || '-'
                })}
              </Text>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={() => setEditingPlayer(null)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                  onPress={handleSaveEditedPlayer}
                >
                  <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveEditBtn')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

// Part 7. 공용 선수 관리 DB 화면 (PlayerManagerScreen) 끝까지






// Part 8. 토너먼트(본선 대진) 화면 (TournamentScreen)
// 주요 내용: 다중 부서(통합부·상위부·하위부 및 사용자 추가 부서) 관리, 부서 삭제 시 Firestore 서브컬렉션(tournaments/{id}/brackets/{sessionId}) 정리, 리그전 예선 순위 자동 불러오기(스네이크 시드 분산), 수동 인원 및 시드 배정, 자동 부전승 처리 및 토너먼트 대진 트리 생성, 승자 선택·번복 및 다음 라운드 자동 진출, 1:1 경기 기록지 모달 및 전체 대진표 이미지 저장·인쇄, 대진표 잠금 보호(isLocked) 및 Firestore 중첩 배열 안전 직렬화(serializeRoundsForFirestore).

// ==========================================
// 🏆 화면 4: 토너먼트 (본선 대진)
// ==========================================
function TournamentScreen({ setScreen }) {
  const { t, locale } = useContext(TranslationContext);
  const { isAdmin, canScore, activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    tourneySessions,
    updateTourneySessions,
    rankingSystem
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState('t1');
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'bracket'
  const [isColorMode, setIsColorMode] = useState(true);

  // 새 부서 추가 모달
  const [showAddDivModal, setShowAddDivModal] = useState(false);
  const [newDivName, setNewDivName] = useState('');

  // 시드 선수 선택 모달
  const [seedModalSlot, setSeedModalSlot] = useState(null);
  const [seedSearch, setSeedSearch] = useState('');

  // 1:1 경기 기록지 모달
  const [selectedMatchInfo, setSelectedMatchInfo] = useState(null);

  const bracketCaptureRef = useRef(null);
  const scorecardCaptureRef = useRef(null);

  // 현재 활성 세션 보정
  const sessions = Array.isArray(tourneySessions) ? tourneySessions : [];
  const activeSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // 현재 세션의 라운드 배열 안전 역직렬화
  const activeRounds = useMemo(() => {
    if (!activeSession) return [];
    return deserializeRoundsFromFirestore(activeSession.rounds, activeSession.roundsMap);
  }, [activeSession]);

  const hasBracket = activeRounds.length > 0;
  const isLocked = Boolean(activeSession?.isLocked);

  // 실제 표시 화면 결정 (비관리자는 항상 대진표 화면, 관리자는 생성 여부에 따라 전환)
  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'bracket';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'bracket') return 'bracket';
    return hasBracket ? 'bracket' : 'setup';
  }, [isAdmin, viewMode, hasBracket]);

  // 공용 선수 DB 정규화 이름 목록
  const allPlayerNames = useMemo(() => {
    return sortPlayers(globalPlayers || []).map((p) => (typeof p === 'string' ? p : p.name));
  }, [globalPlayers]);

  // Firestore 부서별 스냅샷 서브컬렉션 동기화 헬퍼 (중첩 배열 방지: roundsMap 객체로 저장)
  const syncBracketSubdocToFirestore = useCallback(
    async (sessionObj) => {
      if (!activeTourneyId || !sessionObj?.id) return;
      try {
        const roundsArr = deserializeRoundsFromFirestore(sessionObj.rounds, sessionObj.roundsMap);
        await setDoc(
          doc(db, 'tournaments', activeTourneyId, 'brackets', sessionObj.id),
          {
            id: sessionObj.id,
            name: sessionObj.name || '',
            size: sessionObj.size || 4,
            isLocked: Boolean(sessionObj.isLocked),
            roundsMap: serializeRoundsForFirestore(roundsArr),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.warn('Bracket subdoc sync warning:', e?.message || e);
      }
    },
    [activeTourneyId]
  );

  // 특정 세션 필드 업데이트 헬퍼
  const updateSingleTourneySession = useCallback(
    (sessionId, updaterFn, alsoSyncSubdoc = false) => {
      let updatedTarget = null;
      const nextSessions = sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const nextObj = typeof updaterFn === 'function' ? updaterFn(s) : { ...s, ...updaterFn };
        updatedTarget = nextObj;
        return nextObj;
      });
      updateTourneySessions(nextSessions);
      if (alsoSyncSubdoc && updatedTarget) {
        syncBracketSubdocToFirestore(updatedTarget);
      }
    },
    [sessions, updateTourneySessions, syncBracketSubdocToFirestore]
  );

  // 새 부서(토너먼트 탭) 추가
  const handleAddDivision = () => {
    if (!isAdmin) return;
    const trimmed = newDivName.trim();
    if (!trimmed) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }
    const newId = `t_${Date.now()}`;
    const newSession = {
      id: newId,
      name: trimmed,
      isActive: false,
      isLocked: false,
      importMode: false,
      rankStart: '1',
      rankEnd: '2',
      importedPlayers: null,
      numPlayers: '4',
      numGroups: '1',
      seeds: {},
      size: 4,
      entryList: [],
      rounds: []
    };
    updateTourneySessions([...sessions, newSession]);
    setActiveSessionId(newId);
    setViewMode('setup');
    setNewDivName('');
    setShowAddDivModal(false);
  };

  // 부서 삭제 (Firestore 서브컬렉션 brackets/{sessionId} 정리 포함)
  const handleDeleteDivision = (targetSession) => {
    if (!isAdmin || !targetSession || sessions.length <= 1) return;
    if (targetSession.isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const doDeleteDiv = async () => {
      const remaining = sessions.filter((s) => s.id !== targetSession.id);
      updateTourneySessions(remaining);
      if (activeSessionId === targetSession.id && remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
      }
      if (activeTourneyId) {
        try {
          await deleteDoc(doc(db, 'tournaments', activeTourneyId, 'brackets', targetSession.id));
        } catch (e) {
          console.warn('Subcollection bracket delete cleanup:', e?.message || e);
        }
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`[${targetSession.name}] 부서를 삭제하시겠습니까?`)) {
        doDeleteDiv();
      }
    } else {
      Alert.alert(t('delGroup'), `[${targetSession.name}] 부서를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doDeleteDiv }
      ]);
    }
  };

  // 리그전 예선 결과 자동 불러오기
  const handleImportFromLeague = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const rStart = Math.max(1, parseInt(activeSession.rankStart || '1', 10) || 1);
    const rEnd = Math.max(rStart, parseInt(activeSession.rankEnd || '2', 10) || rStart);

    const groupRankedLists = [];
    (leagueSessions || []).forEach((g) => {
      if (!Array.isArray(g.players) || g.players.length === 0) return;
      const matchMap = {};
      (g.matches || []).forEach((m) => {
        matchMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const standings = calculateStandingsData(
        g.players,
        g.matches || [],
        rankingSystem,
        matchMap,
        g.tieBreakers || {}
      );
      const picked = standings
        .filter((row) => row.internalRank >= rStart && row.internalRank <= rEnd)
        .map((row) => row.name);
      if (picked.length > 0) {
        groupRankedLists.push(picked);
      }
    });

    // 순위별 라운드-로빈(스네이크) 순서로 추출해 각 조 1위들을 상위 시드로 분산 배치
    const imported = [];
    const maxLen = groupRankedLists.reduce((acc, arr) => Math.max(acc, arr.length), 0);
    for (let rankIdx = 0; rankIdx < maxLen; rankIdx++) {
      const orderedGroups =
        rankIdx % 2 === 0 ? groupRankedLists : [...groupRankedLists].reverse();
      orderedGroups.forEach((grpArr) => {
        if (grpArr[rankIdx] && !imported.includes(grpArr[rankIdx])) {
          imported.push(grpArr[rankIdx]);
        }
      });
    }

    if (imported.length < 2) {
      Alert.alert(t('notice'), t('noImportData'));
      return;
    }
    if (imported.length > 256) {
      Alert.alert(t('notice'), t('maxPlayersReq'));
      return;
    }

    const autoSeeds = {};
    imported.forEach((name, idx) => {
      autoSeeds[String(idx + 1)] = name;
    });

    updateSingleTourneySession(activeSession.id, {
      importMode: true,
      importedPlayers: imported,
      numPlayers: String(imported.length),
      numGroups: String(Math.max(1, groupRankedLists.length)),
      seeds: autoSeeds
    });

    Alert.alert(t('notice'), t('importSuccess', { count: imported.length }));
  };

  // 대진표 생성 실행
  const handleGenerateBracket = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const executeBuild = () => {
      let participants = [];
      if (activeSession.importMode && Array.isArray(activeSession.importedPlayers) && activeSession.importedPlayers.length >= 2) {
        participants = [...activeSession.importedPlayers];
      } else {
        const count = parseInt(activeSession.numPlayers || '0', 10);
        if (isNaN(count) || count < 2) {
          Alert.alert(t('notice'), t('minPlayersReq'));
          return;
        }
        if (count > 256) {
          Alert.alert(t('notice'), t('maxPlayersReq'));
          return;
        }

        const seedsObj = activeSession.seeds || {};
        const seededList = [];
        for (let i = 1; i <= count; i++) {
          const picked = seedsObj[String(i)];
          if (picked && !seededList.includes(picked)) {
            seededList.push(picked);
          }
        }

        const remainingPool = shuffleArray(
          allPlayerNames.filter((name) => !seededList.includes(name))
        );
        participants = [...seededList];
        let poolIdx = 0;
        while (participants.length < count) {
          if (poolIdx < remainingPool.length) {
            participants.push(remainingPool[poolIdx++]);
          } else {
            participants.push(`선수${participants.length + 1}`);
          }
        }
      }

      if (participants.length < 2) {
        Alert.alert(t('notice'), t('minPlayersReq'));
        return;
      }
      if (participants.length > 256) {
        Alert.alert(t('notice'), t('maxPlayersReq'));
        return;
      }

      // 브래킷 크기 (2의 거듭제곱, 최소 2)
      let bracketSize = 2;
      while (bracketSize < participants.length) {
        bracketSize *= 2;
      }

      // 표준 시드 순서로 슬롯 배치 (상위 시드 우선 부전승 배정)
      const seedOrder = getStandardBracketOrder(bracketSize);
      const slots = new Array(bracketSize).fill('BYE');
      seedOrder.forEach((seedRank, slotIdx) => {
        if (seedRank <= participants.length) {
          slots[slotIdx] = participants[seedRank - 1];
        } else {
          slots[slotIdx] = 'BYE';
        }
      });

      const totalRounds = Math.log2(bracketSize);
      const rounds = [];

      // 1라운드 생성
      const round1 = [];
      for (let i = 0; i < bracketSize; i += 2) {
        const p1 = slots[i];
        const p2 = slots[i + 1];
        const isByeMatch = p1 === 'BYE' || p2 === 'BYE';
        const autoWinner =
          p1 === 'BYE' && p2 === 'BYE'
            ? 'BYE'
            : p1 === 'BYE'
            ? p2
            : p2 === 'BYE'
            ? p1
            : null;
        const refCandidate =
          participants[(i / 2 + 2) % participants.length] || participants[0] || '-';

        round1.push({
          id: `r0_m${i / 2}`,
          roundIndex: 0,
          matchIndex: i / 2,
          p1,
          p2,
          winner: autoWinner,
          isBye: isByeMatch,
          ref: isByeMatch ? '-' : refCandidate
        });
      }
      rounds.push(round1);

      // 2라운드 ~ 결승전 빈 슬롯 생성 및 1라운드 부전승 자동 진출
      for (let r = 1; r < totalRounds; r++) {
        const prevRound = rounds[r - 1];
        const currMatches = [];
        for (let m = 0; m < prevRound.length; m += 2) {
          const leftWinner = prevRound[m]?.winner || null;
          const rightWinner = prevRound[m + 1]?.winner || null;
          const refCandidate =
            participants[(m + r + 1) % participants.length] || participants[0] || '-';
          currMatches.push({
            id: `r${r}_m${m / 2}`,
            roundIndex: r,
            matchIndex: m / 2,
            p1: leftWinner,
            p2: rightWinner,
            winner: null,
            isBye: false,
            ref: refCandidate
          });
        }
        rounds.push(currMatches);
      }

      updateSingleTourneySession(
        activeSession.id,
        {
          isActive: true,
          size: bracketSize,
          entryList: participants,
          rounds
        },
        true
      );
      setViewMode('bracket');
    };

    if (hasBracket) {
      if (Platform.OS === 'web') {
        if (window.confirm(`${t('matchWarningTitle')}\n${t('matchWarningDesc')}`)) {
          executeBuild();
        }
      } else {
        Alert.alert(t('matchWarningTitle'), t('matchWarningDesc'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: executeBuild }
        ]);
      }
    } else {
      executeBuild();
    }
  };

  // 대진표 초기화
  const handleResetBracket = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const doReset = async () => {
      updateSingleTourneySession(
        activeSession.id,
        {
          isActive: false,
          rounds: [],
          roundsMap: {},
          entryList: []
        },
        true
      );
      setViewMode('setup');
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('reset'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  // 대진표 잠금 토글
  const handleToggleLock = () => {
    if (!isAdmin || !activeSession) return;
    const nextLocked = !isLocked;
    updateSingleTourneySession(
      activeSession.id,
      { isLocked: nextLocked },
      true
    );
  };

  // 승자 선택 및 다음 라운드 진출 (번복 시 하위 라운드 연쇄 초기화)
  const handleSelectWinner = (roundIdx, matchIdx, chosenPlayer) => {
    if (!canScore || !activeSession || isLocked) return;
    if (!chosenPlayer || chosenPlayer === 'BYE') return;

    const clonedRounds = activeRounds.map((rArr) => rArr.map((m) => ({ ...m })));
    const match = clonedRounds[roundIdx]?.[matchIdx];
    if (!match || !match.p1 || !match.p2 || match.p1 === 'BYE' || match.p2 === 'BYE') return;

    const prevWinner = match.winner;
    const nextWinner = prevWinner === chosenPlayer ? null : chosenPlayer;
    match.winner = nextWinner;

    // 다음 라운드 슬롯 갱신
    let currR = roundIdx;
    let currM = matchIdx;
    let propagatedPlayer = nextWinner;

    while (currR + 1 < clonedRounds.length) {
      const nextRoundIdx = currR + 1;
      const nextMatchIdx = Math.floor(currM / 2);
      const isTopSlot = currM % 2 === 0;
      const nextMatch = clonedRounds[nextRoundIdx]?.[nextMatchIdx];
      if (!nextMatch) break;

      const oldSlotPlayer = isTopSlot ? nextMatch.p1 : nextMatch.p2;
      if (isTopSlot) {
        nextMatch.p1 = propagatedPlayer;
      } else {
        nextMatch.p2 = propagatedPlayer;
      }

      // 기존 진출자가 바뀌었거나 취소되었으면 이후 라운드 승자도 연쇄 초기화
      if (oldSlotPlayer !== propagatedPlayer && nextMatch.winner) {
        nextMatch.winner = null;
      }

      currR = nextRoundIdx;
      currM = nextMatchIdx;
      propagatedPlayer = nextMatch.winner;
    }

    updateSingleTourneySession(
      activeSession.id,
      { rounds: clonedRounds },
      true
    );
  };

  // 이미지 캡처 및 갤러리/웹 다운로드 저장
  const handleSaveViewImage = async (targetRef, fileNamePrefix) => {
    try {
      if (Platform.OS === 'web') {
        const uri = await captureRef(targetRef, { format: 'png', quality: 1 });
        const link = document.createElement('a');
        link.href = uri;
        link.download = `${fileNamePrefix}_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
        return;
      }

      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('needPermission'), t('permissionDesc'));
        return;
      }
      const uri = await captureRef(targetRef, { format: 'png', quality: 1 });
      await MediaLibrary.saveToLibraryAsync(uri);
      Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
    } catch (e) {
      console.error('Capture error:', e);
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  // 최종 결과 텍스트 공유/복사
  const handleShareTournamentSummary = async () => {
    if (!activeSession || activeRounds.length === 0) {
      Alert.alert(t('notice'), t('notFinished'));
      return;
    }
    const finalMatch = activeRounds[activeRounds.length - 1]?.[0];
    if (!finalMatch || !finalMatch.winner) {
      Alert.alert(t('notice'), t('notFinished'));
      return;
    }

    const winner = finalMatch.winner;
    const runnerUp = finalMatch.p1 === winner ? finalMatch.p2 : finalMatch.p1;
    let thirds = t('none');

    if (activeRounds.length >= 2) {
      const semiMatches = activeRounds[activeRounds.length - 2] || [];
      const semiLosers = semiMatches
        .map((m) => {
          if (!m.winner) return null;
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          return loser && loser !== 'BYE' ? loser : null;
        })
        .filter(Boolean);
      if (semiLosers.length > 0) {
        thirds = semiLosers.join(', ');
      }
    }

    const summaryText = t('tourneyResultText', {
      groupName: activeSession.name,
      winner,
      runnerUp: runnerUp || '-',
      thirds
    });

    if (Platform.OS === 'web') {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(summaryText);
        }
        Alert.alert(t('exportSuccess'), summaryText);
      } catch (e) {
        Alert.alert(activeSession.name, summaryText);
      }
    } else {
      try {
        await Share.share({ message: summaryText });
      } catch (e) {}
    }
  };

  const getRoundLabel = (roundIdx, totalRounds) => {
    const remaining = Math.pow(2, totalRounds - roundIdx);
    if (remaining === 2) return t('finals');
    return t('roundOf', { size: remaining });
  };

  if (!activeSession) {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setScreen('Home')}>
            <Text style={styles.backBtn}>{t('backToMain')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('tournamentBtn')}</Text>
          <View style={{ width: 50 }} />
        </View>
      </View>
    );
  }

  const parsedNumPlayers = Math.min(256, Math.max(2, parseInt(activeSession.numPlayers || '4', 10) || 4));
  let previewBracketSize = 2;
  while (previewBracketSize < parsedNumPlayers) {
    previewBracketSize *= 2;
  }
  const previewByes = previewBracketSize - parsedNumPlayers;

  return (
    <View style={styles.screenContainer}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {effectiveView === 'setup'
            ? t('tournamentSetupTitle', { groupName: activeSession.name })
            : hasBracket
            ? t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size || previewBracketSize })
            : t('bracketBoard', { groupName: activeSession.name })}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {isAdmin && effectiveView === 'setup' && hasBracket && (
            <TouchableOpacity
              onPress={() => setViewMode('bracket')}
              style={{ backgroundColor: '#1A73E8', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8 }}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 12 }}>{t('goToActiveGame')}</Text>
            </TouchableOpacity>
          )}
          {isAdmin && effectiveView === 'bracket' && (
            <TouchableOpacity
              onPress={() => {
                if (isLocked) {
                  Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
                  return;
                }
                setViewMode('setup');
              }}
              style={{ backgroundColor: '#eef2f6', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8 }}
            >
              <Text style={{ color: '#1A73E8', fontWeight: 'bold', fontSize: 12 }}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* 부서 선택 탭 바 */}
      <View style={{ backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#e0e0e0' }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 9, gap: 8, alignItems: 'center' }}
        >
          {sessions.map((s) => {
            const isCurr = s.id === activeSession.id;
            return (
              <TouchableOpacity
                key={s.id}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
                style={[styles.groupTabBtn, isCurr && styles.groupTabBtnActive]}
              >
                <Text style={[styles.groupTabText, isCurr && styles.groupTabTextActive]}>
                  {s.isLocked ? '🔒 ' : ''}{s.name}
                </Text>
              </TouchableOpacity>
            );
          })}

          {isAdmin && (
            <TouchableOpacity
              onPress={() => {
                setNewDivName('');
                setShowAddDivModal(true);
              }}
              style={[styles.groupTabBtn, { backgroundColor: '#e8f0fe', borderColor: '#1A73E8' }]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>{t('addGroup')}</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>

      {/* 잠금 배너 표시 */}
      {isLocked && (
        <View style={styles.lockedBannerBox}>
          <Text style={styles.lockedBannerText}>{t('bracketLockedBanner')}</Text>
        </View>
      )}

      {/* ========================================== */}
      {/* A. 관리자용 토너먼트 설정 화면              */}
      {/* ========================================== */}
      {effectiveView === 'setup' && isAdmin ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 90 }} keyboardShouldPersistTaps="handled">
          <View style={styles.cardBox}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.sectionTitle}>{t('basicInfo')}</Text>
              {sessions.length > 1 && (
                <TouchableOpacity
                  onPress={() => handleDeleteDivision(activeSession)}
                  style={{
                    backgroundColor: '#fff5f5',
                    paddingVertical: 5,
                    paddingHorizontal: 10,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: '#f5c2c7'
                  }}
                >
                  <Text style={{ color: '#D93025', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
                </TouchableOpacity>
              )}
            </View>

            {/* 모드 선택: 리그전 불러오기 vs 직접 설정 */}
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
              <TouchableOpacity
                onPress={() => updateSingleTourneySession(activeSession.id, { importMode: true })}
                style={[
                  styles.modeToggleBtn,
                  activeSession.importMode && styles.modeToggleBtnActive
                ]}
              >
                <Text
                  style={[
                    styles.modeToggleText,
                    activeSession.importMode && styles.modeToggleTextActive
                  ]}
                >
                  {t('importLeague')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() =>
                  updateSingleTourneySession(activeSession.id, { importMode: false, importedPlayers: null })
                }
                style={[
                  styles.modeToggleBtn,
                  !activeSession.importMode && styles.modeToggleBtnActive
                ]}
              >
                <Text
                  style={[
                    styles.modeToggleText,
                    !activeSession.importMode && styles.modeToggleTextActive
                  ]}
                >
                  {t('manualSelect')}
                </Text>
              </TouchableOpacity>
            </View>

            {activeSession.importMode ? (
              <View>
                <Text style={styles.fieldLabel}>{t('rankRange')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                  <TextInput
                    style={[styles.input, { flex: 0, width: 70, textAlign: 'center', backgroundColor: '#f9f9f9', borderRadius: 8 }]}
                    keyboardType="numeric"
                    value={String(activeSession.rankStart || '1')}
                    onChangeText={(v) =>
                      updateSingleTourneySession(activeSession.id, { rankStart: v.replace(/[^0-9]/g, '') })
                    }
                  />
                  <Text style={{ fontSize: 14, color: '#333' }}>~</Text>
                  <TextInput
                    style={[styles.input, { flex: 0, width: 70, textAlign: 'center', backgroundColor: '#f9f9f9', borderRadius: 8 }]}
                    keyboardType="numeric"
                    value={String(activeSession.rankEnd || '2')}
                    onChangeText={(v) =>
                      updateSingleTourneySession(activeSession.id, { rankEnd: v.replace(/[^0-9]/g, '') })
                    }
                  />
                  <Text style={{ fontSize: 14, color: '#333', fontWeight: 'bold' }}>{t('toRank')}</Text>
                </View>

                <TouchableOpacity
                  style={[styles.genBtn, { backgroundColor: '#34A853', marginBottom: 14 }]}
                  onPress={handleImportFromLeague}
                >
                  <Text style={styles.genBtnText}>{t('importBtn')}</Text>
                </TouchableOpacity>

                {Array.isArray(activeSession.importedPlayers) && activeSession.importedPlayers.length > 0 && (
                  <View style={{ backgroundColor: '#f8f9fa', padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#e0e0e0' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 13, color: '#1A73E8', marginBottom: 8 }}>
                      {t('importedCount', { count: activeSession.importedPlayers.length })}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {activeSession.importedPlayers.map((pName, idx) => (
                        <View
                          key={`${pName}_${idx}`}
                          style={{
                            backgroundColor: '#fff',
                            paddingVertical: 5,
                            paddingHorizontal: 9,
                            borderRadius: 14,
                            borderWidth: 1,
                            borderColor: '#d2e3fc'
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>
                            #{idx + 1} {pName}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}
              </View>
            ) : (
              <View>
                <Text style={styles.fieldLabel}>{t('totalPlayers')}</Text>
                <TextInput
                  style={[styles.input, { flex: 0, backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 8 }]}
                  keyboardType="numeric"
                  value={String(activeSession.numPlayers || '4')}
                  onChangeText={(v) =>
                    updateSingleTourneySession(activeSession.id, { numPlayers: v.replace(/[^0-9]/g, '') })
                  }
                />
                <Text style={{ fontSize: 12, color: '#1A73E8', fontWeight: 'bold', marginBottom: 14 }}>
                  {t('autoByeInfo', { size: previewBracketSize, byes: previewByes })}
                </Text>

                {/* 시드 배정 슬롯 (최대 16번 시드까지 UI 노출) */}
                <Text style={[styles.sectionTitle, { fontSize: 15, marginBottom: 10 }]}>
                  {t('seedAssignment')}
                </Text>
                {Array.from({ length: Math.min(parsedNumPlayers, 16) }, (_, idx) => {
                  const slotNum = String(idx + 1);
                  const assigned = (activeSession.seeds || {})[slotNum] || '';
                  return (
                    <View
                      key={slotNum}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingVertical: 8,
                        borderBottomWidth: 1,
                        borderColor: '#eee'
                      }}
                    >
                      <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#444' }}>
                        {t('seedSlot', { num: slotNum })}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <TouchableOpacity
                          onPress={() => {
                            setSeedSearch('');
                            setSeedModalSlot(slotNum);
                          }}
                          style={{
                            backgroundColor: assigned ? '#e8f0fe' : '#f1f3f4',
                            paddingVertical: 6,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: assigned ? '#1A73E8' : '#ccc'
                          }}
                        >
                          <Text style={{ fontSize: 13, fontWeight: 'bold', color: assigned ? '#1A73E8' : '#666' }}>
                            {assigned || t('unselected')}
                          </Text>
                        </TouchableOpacity>
                        {assigned ? (
                          <TouchableOpacity
                            onPress={() => {
                              const nextSeeds = { ...(activeSession.seeds || {}) };
                              delete nextSeeds[slotNum];
                              updateSingleTourneySession(activeSession.id, { seeds: nextSeeds });
                            }}
                            style={{ padding: 6 }}
                          >
                            <Text style={{ color: '#EA4335', fontWeight: 'bold' }}>✕</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            <TouchableOpacity
              style={[styles.genBtn, { backgroundColor: '#1A73E8', marginTop: 20 }]}
              onPress={handleGenerateBracket}
            >
              <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      ) : (
        /* ========================================== */
        /* B. 토너먼트 대진표 화면 (관전·진행·관리)     */
        /* ========================================== */
        <View style={{ flex: 1 }}>
          {/* 대진표 상단 툴바 */}
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 6,
              padding: 10,
              backgroundColor: '#f8f9fa',
              borderBottomWidth: 1,
              borderColor: '#e0e0e0',
              alignItems: 'center'
            }}
          >
            <TouchableOpacity
              onPress={() => setIsColorMode((v) => !v)}
              style={[styles.toolChipBtn, isColorMode && { backgroundColor: '#e8f0fe', borderColor: '#1A73E8' }]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: isColorMode ? '#1A73E8' : '#444' }}>
                {isColorMode ? t('colorOn') : t('colorOff')}
              </Text>
            </TouchableOpacity>

            {hasBracket && (
              <>
                <TouchableOpacity
                  onPress={() => handleSaveViewImage(bracketCaptureRef, `${activeSession.name}_대진표`)}
                  style={styles.toolChipBtn}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>
                    📸 {t('saveFullImage')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleShareTournamentSummary}
                  style={styles.toolChipBtn}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#188038' }}>
                    🏆 {t('export')}
                  </Text>
                </TouchableOpacity>

                {Platform.OS === 'web' && (
                  <TouchableOpacity
                    onPress={() => typeof window !== 'undefined' && window.print()}
                    style={styles.toolChipBtn}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>{t('printBtn')}</Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {isAdmin && hasBracket && (
              <>
                <TouchableOpacity
                  onPress={handleToggleLock}
                  style={[
                    styles.toolChipBtn,
                    {
                      backgroundColor: isLocked ? '#fff5f5' : '#eaf3de',
                      borderColor: isLocked ? '#D93025' : '#81C784'
                    }
                  ]}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: isLocked ? '#D93025' : '#2E7D32' }}>
                    {isLocked
                      ? locale === 'en'
                        ? '🔓 Unlock'
                        : '🔓 잠금 해제'
                      : locale === 'en'
                      ? '🔒 Lock Bracket'
                      : '🔒 대진 잠금'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleResetBracket}
                  style={[styles.toolChipBtn, { backgroundColor: '#fff5f5', borderColor: '#f5c2c7' }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#EA4335' }}>{t('resetBoardBtn')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {!hasBracket ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
              <Text style={{ fontSize: 40, marginBottom: 12 }}>🏆</Text>
              <Text style={{ fontSize: 15, color: '#555', textAlign: 'center', lineHeight: 23, fontWeight: 'bold' }}>
                {t('waitingTourneyStart', { groupName: activeSession.name })}
              </Text>
            </View>
          ) : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 80 }}>
              <ScrollView horizontal showsHorizontalScrollIndicator={true}>
                <View
                  ref={bracketCaptureRef}
                  collapsable={false}
                  style={{
                    flexDirection: 'row',
                    padding: 18,
                    backgroundColor: '#fff',
                    gap: 24
                  }}
                >
                  {activeRounds.map((roundMatches, rIdx) => {
                    const totalR = activeRounds.length;
                    const cardSpacing = Math.pow(2, rIdx) * 14;
                    return (
                      <View key={`round_${rIdx}`} style={{ width: 220 }}>
                        <View
                          style={{
                            backgroundColor: rIdx === totalR - 1 ? '#FBBC04' : '#1A73E8',
                            paddingVertical: 8,
                            paddingHorizontal: 12,
                            borderRadius: 8,
                            marginBottom: 14,
                            alignItems: 'center'
                          }}
                        >
                          <Text
                            style={{
                              fontWeight: 'bold',
                              fontSize: 14,
                              color: rIdx === totalR - 1 ? '#222' : '#fff'
                            }}
                          >
                            {getRoundLabel(rIdx, totalR)}
                          </Text>
                        </View>

                        <View style={{ justifyContent: 'space-around', flex: 1, gap: cardSpacing }}>
                          {(roundMatches || []).map((match, mIdx) => {
                            const p1Text = match.p1 === 'BYE' ? t('bye') : match.p1 || t('waiting');
                            const p2Text = match.p2 === 'BYE' ? t('bye') : match.p2 || t('waiting');
                            const p1IsWinner = Boolean(match.winner && match.winner === match.p1);
                            const p2IsWinner = Boolean(match.winner && match.winner === match.p2);
                            const canPick =
                              canScore &&
                              !isLocked &&
                              !match.isBye &&
                              match.p1 &&
                              match.p2 &&
                              match.p1 !== 'BYE' &&
                              match.p2 !== 'BYE';

                            return (
                              <View key={match.id || `m_${mIdx}`} style={styles.bracketMatchCard}>
                                {/* 경기 헤더 (심판 + 1:1 기록지 버튼) */}
                                <View
                                  style={{
                                    flexDirection: 'row',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    backgroundColor: '#f1f3f4',
                                    paddingHorizontal: 8,
                                    paddingVertical: 4,
                                    borderBottomWidth: 1,
                                    borderColor: '#e0e0e0'
                                  }}
                                >
                                  <Text style={{ fontSize: 11, color: '#555', fontWeight: 'bold' }} numberOfLines={1}>
                                    #{mIdx + 1} · {t('referee', { ref: match.ref || '-' })}
                                  </Text>
                                  {!match.isBye && (
                                    <TouchableOpacity
                                      onPress={() =>
                                        setSelectedMatchInfo({
                                          match,
                                          roundLabel: getRoundLabel(rIdx, totalR),
                                          matchNum: mIdx + 1
                                        })
                                      }
                                      style={{ paddingHorizontal: 4 }}
                                    >
                                      <Text style={{ fontSize: 12 }}>📋</Text>
                                    </TouchableOpacity>
                                  )}
                                </View>

                                {/* 선수 1 슬롯 */}
                                <TouchableOpacity
                                  disabled={!canPick}
                                  onPress={() => handleSelectWinner(rIdx, mIdx, match.p1)}
                                  style={[
                                    styles.bracketPlayerRow,
                                    { borderBottomWidth: 1, borderColor: '#eee' },
                                    p1IsWinner && { backgroundColor: '#e8f0fe' }
                                  ]}
                                >
                                  <Text
                                    style={{
                                      fontSize: 13,
                                      fontWeight: p1IsWinner ? 'bold' : '600',
                                      color:
                                        match.p1 === 'BYE' || !match.p1
                                          ? '#999'
                                          : getColorForPlayer(match.p1, isColorMode),
                                      flex: 1
                                    }}
                                    numberOfLines={1}
                                  >
                                    {p1Text}
                                  </Text>
                                  {p1IsWinner && <Text style={{ fontSize: 12 }}>👑</Text>}
                                </TouchableOpacity>

                                {/* 선수 2 슬롯 */}
                                <TouchableOpacity
                                  disabled={!canPick}
                                  onPress={() => handleSelectWinner(rIdx, mIdx, match.p2)}
                                  style={[
                                    styles.bracketPlayerRow,
                                    p2IsWinner && { backgroundColor: '#e8f0fe' }
                                  ]}
                                >
                                  <Text
                                    style={{
                                      fontSize: 13,
                                      fontWeight: p2IsWinner ? 'bold' : '600',
                                      color:
                                        match.p2 === 'BYE' || !match.p2
                                          ? '#999'
                                          : getColorForPlayer(match.p2, isColorMode),
                                      flex: 1
                                    }}
                                    numberOfLines={1}
                                  >
                                    {p2Text}
                                  </Text>
                                  {p2IsWinner && <Text style={{ fontSize: 12 }}>👑</Text>}
                                </TouchableOpacity>
                              </View>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            </ScrollView>
          )}
        </View>
      )}

      {/* 모달 1: 새 부서 추가 */}
      <Modal visible={showAddDivModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[
                styles.input,
                { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 16 }
              ]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={newDivName}
              onChangeText={setNewDivName}
              maxLength={25}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={() => setShowAddDivModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={handleAddDivision}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('addBtn')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 모달 2: 시드 선수 선택 */}
      <Modal visible={Boolean(seedModalSlot)} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 20, maxHeight: '80%' }]}>
            <Text style={[styles.sectionTitle, { fontSize: 16, marginBottom: 10 }]}>
              {t('seedSlot', { num: seedModalSlot || '' })}
            </Text>
            <TextInput
              style={[
                styles.input,
                { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 10 }
              ]}
              placeholder={t('searchPlayerPlaceholder')}
              placeholderTextColor="#999"
              value={seedSearch}
              onChangeText={setSeedSearch}
            />
            <ScrollView style={{ maxHeight: 300 }}>
              {allPlayerNames
                .filter((name) => name.toLowerCase().includes(seedSearch.trim().toLowerCase()))
                .map((name) => {
                  const alreadySeeded = Object.values(activeSession.seeds || {}).includes(name);
                  return (
                    <TouchableOpacity
                      key={name}
                      disabled={alreadySeeded}
                      onPress={() => {
                        const nextSeeds = { ...(activeSession.seeds || {}), [seedModalSlot]: name };
                        updateSingleTourneySession(activeSession.id, { seeds: nextSeeds });
                        setSeedModalSlot(null);
                      }}
                      style={{
                        paddingVertical: 11,
                        paddingHorizontal: 10,
                        borderBottomWidth: 1,
                        borderColor: '#eee',
                        opacity: alreadySeeded ? 0.4 : 1
                      }}
                    >
                      <Text style={{ fontSize: 14, fontWeight: 'bold', color: '#222' }}>{name}</Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
            <TouchableOpacity
              style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 12 }}
              onPress={() => setSeedModalSlot(null)}
            >
              <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 모달 3: 토너먼트 1:1 경기 심판 기록지 */}
      <Modal visible={Boolean(selectedMatchInfo)} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 18, width: '94%', maxWidth: 460 }]}>
            {selectedMatchInfo && (
              <>
                <View
                  ref={scorecardCaptureRef}
                  collapsable={false}
                  style={{
                    backgroundColor: '#fff',
                    padding: 16,
                    borderWidth: 2,
                    borderColor: '#222',
                    borderRadius: 6
                  }}
                >
                  <Text style={{ fontSize: 16, fontWeight: 'bold', textAlign: 'center', color: '#111', marginBottom: 4 }}>
                    {t('matchScorecardTitle', { groupName: `${activeSession.name} · ${selectedMatchInfo.roundLabel}` })}
                  </Text>
                  <Text style={{ fontSize: 12, textAlign: 'center', color: '#555', marginBottom: 12 }}>
                    #{selectedMatchInfo.matchNum} | {t('matchRefAndTable', { ref: selectedMatchInfo.match.ref || '-' })}
                  </Text>

                  {/* 세트별 점수 기입 표 */}
                  <View style={{ borderWidth: 1, borderColor: '#333' }}>
                    <View style={{ flexDirection: 'row', backgroundColor: '#f1f3f4', borderBottomWidth: 1, borderColor: '#333' }}>
                      <Text style={[styles.scorecardCell, { flex: 2, fontWeight: 'bold' }]}>{t('name')}</Text>
                      {[1, 2, 3, 4, 5].map((setNum) => (
                        <Text key={setNum} style={[styles.scorecardCell, { flex: 1, fontWeight: 'bold' }]}>
                          {setNum}
                        </Text>
                      ))}
                      <Text style={[styles.scorecardCell, { flex: 1.2, fontWeight: 'bold' }]}>{t('sign')}</Text>
                    </View>

                    {[selectedMatchInfo.match.p1, selectedMatchInfo.match.p2].map((pName, idx) => (
                      <View
                        key={idx}
                        style={{
                          flexDirection: 'row',
                          borderBottomWidth: idx === 0 ? 1 : 0,
                          borderColor: '#333',
                          minHeight: 38,
                          alignItems: 'center'
                        }}
                      >
                        <Text style={[styles.scorecardCell, { flex: 2, fontWeight: 'bold' }]} numberOfLines={1}>
                          {pName || t('waiting')}
                        </Text>
                        {[1, 2, 3, 4, 5].map((setNum) => (
                          <Text key={setNum} style={[styles.scorecardCell, { flex: 1 }]}>
                            {' '}
                          </Text>
                        ))}
                        <Text style={[styles.scorecardCell, { flex: 1.2 }]}> </Text>
                      </View>
                    ))}
                  </View>

                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333', marginTop: 12 }}>
                    {t('finalScore')}   ____  :  ____
                  </Text>
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333', marginTop: 8 }}>
                    {t('finalWinner')}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                    onPress={() => setSelectedMatchInfo(null)}
                  >
                    <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                    onPress={() =>
                      handleSaveViewImage(
                        scorecardCaptureRef,
                        `${activeSession.name}_${selectedMatchInfo.roundLabel}_기록지`
                      )
                    }
                  >
                    <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 8. 토너먼트(본선 대진) 화면 (TournamentScreen) 끝까지






// Part 9. 리그전(조별 예선) 화면 (LeagueScreen)
// 주요 내용: 다중 조(1조, 2조 및 사용자 추가 조) 편성 및 관리, 공용 선수 DB 연동 및 명단 템플릿 저장/불러오기(최대 10개), 연속 경기 최소화 및 공정 심판 자동 배정 대진 생성기, 다중 기기 동시 점수 병합 입력(updateLeagueMatchScore), 실시간 교차표 현황판·상세 순위표(승점 우선/다승 우선 전환, 승자승, 수동 동률 순위 결정), 조별 대진표 잠금 보호(isLocked), 현황판·순위표·심판 기록지(모아찍기/개별 저장)·전체 조 상위권 요약 이미지 저장 및 인쇄.

// 공정한 리그전 경기 순서(연속 경기 최소화) 및 심판 자동 배정 헬퍼
function buildFairLeagueSchedule(players) {
  const n = players.length;
  if (n < 2) return [];

  // 1. 모든 가능한 1:1 대진 쌍 생성
  const allPairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      allPairs.push([players[i], players[j]]);
    }
  }

  // 2. 직전 경기 출전 선수가 연속으로 경기에 들어가지 않도록 그리디 정렬
  const orderedPairs = [];
  const remaining = [...allPairs];
  const playCount = {};
  players.forEach((p) => {
    playCount[p] = 0;
  });

  let lastPlayers = new Set();
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestScore = Infinity;

    for (let idx = 0; idx < remaining.length; idx++) {
      const [p1, p2] = remaining[idx];
      const consecutivePenalty = (lastPlayers.has(p1) ? 100 : 0) + (lastPlayers.has(p2) ? 100 : 0);
      const balancePenalty = (playCount[p1] + playCount[p2]) * 5;
      const score = consecutivePenalty + balancePenalty + idx * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    orderedPairs.push(picked);
    playCount[picked[0]] += 1;
    playCount[picked[1]] += 1;
    lastPlayers = new Set(picked);
  }

  // 3. 각 경기별 심판 자동 배정 (출전자 제외, 직전/다음 경기 출전자 가급적 제외, 심판 횟수 균등 배분)
  const refCount = {};
  players.forEach((p) => {
    refCount[p] = 0;
  });

  return orderedPairs.map(([p1, p2], idx) => {
    let assignedRef = '-';
    if (n >= 3) {
      const prevPair = idx > 0 ? orderedPairs[idx - 1] : [];
      const nextPair = idx + 1 < orderedPairs.length ? orderedPairs[idx + 1] : [];
      const candidates = players.filter((p) => p !== p1 && p !== p2);

      candidates.sort((a, b) => {
        const busyA = (prevPair.includes(a) ? 2 : 0) + (nextPair.includes(a) ? 2 : 0);
        const busyB = (prevPair.includes(b) ? 2 : 0) + (nextPair.includes(b) ? 2 : 0);
        const scoreA = refCount[a] * 10 + busyA;
        const scoreB = refCount[b] * 10 + busyB;
        return scoreA - scoreB;
      });

      assignedRef = candidates[0];
      refCount[assignedRef] += 1;
    }

    return {
      id: `m_${idx + 1}_${p1}_${p2}`,
      matchNum: idx + 1,
      p1,
      p2,
      s1: '',
      s2: '',
      ref: assignedRef,
      completed: false
    };
  });
}

// ==========================================
// 🔄 화면 5: 리그전 (조별 예선)
// ==========================================
function LeagueScreen({ setScreen }) {
  const { t, locale } = useContext(TranslationContext);
  const { isAdmin, canScore } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    updateLeagueSessions,
    updateLeagueMatchScore,
    rankingSystem,
    updateRankingSystem,
    savedTemplates,
    updateSavedTemplates
  } = useContext(TournamentContext);

  const [activeGroupId, setActiveGroupId] = useState('g1');
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'board'
  const [isColorMode, setIsColorMode] = useState(true);
  const [sortMode, setSortMode] = useState('order'); // 'order' | 'name' | 'class'
  const [dbSearchQuery, setDbSearchQuery] = useState('');

  // 모달 상태
  const [showAddGroupModal, setShowAddGroupModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');

  const [showSaveListModal, setShowSaveListModal] = useState(false);
  const [saveListName, setSaveListName] = useState('');

  const [showLoadListModal, setShowLoadListModal] = useState(false);
  const [showTieBreakerModal, setShowTieBreakerModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);

  // 이미지 캡처용 Refs
  const matrixCaptureRef = useRef(null);
  const standingsCaptureRef = useRef(null);
  const allScorecardsCaptureRef = useRef(null);
  const summaryCaptureRef = useRef(null);
  const individualCardRefs = useRef({});

  const sessions = Array.isArray(leagueSessions) ? leagueSessions : [];
  const activeGroup = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((g) => g.id === activeGroupId) || sessions[0];
  }, [sessions, activeGroupId]);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((g) => g.id === activeGroupId)) {
      setActiveGroupId(sessions[0].id);
    }
  }, [sessions, activeGroupId]);

  const hasMatches = Boolean(activeGroup && Array.isArray(activeGroup.matches) && activeGroup.matches.length > 0);
  const isLocked = Boolean(activeGroup?.isLocked);

  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'board';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'board') return 'board';
    return hasMatches ? 'board' : 'setup';
  }, [isAdmin, viewMode, hasMatches]);

  // 공용 선수 DB 정규화 목록
  const normalizedGlobalPlayers = useMemo(() => {
    return sortPlayers(globalPlayers || []).map((item) => {
      if (typeof item === 'string') return { name: item, club: DEFAULT_CLUB_KEY };
      return { name: item.name, club: item.club || DEFAULT_CLUB_KEY };
    });
  }, [globalPlayers]);

  // 현재 조에 아직 포함되지 않은 선택 가능 선수 목록
  const availablePlayersForGroup = useMemo(() => {
    const selectedSet = new Set(activeGroup?.players || []);
    const q = dbSearchQuery.trim().toLowerCase();
    return normalizedGlobalPlayers.filter((p) => {
      if (selectedSet.has(p.name)) return false;
      if (!q) return true;
      const clubLabel = getDisplayClubName(p.club, t).toLowerCase();
      return p.name.toLowerCase().includes(q) || clubLabel.includes(q);
    });
  }, [normalizedGlobalPlayers, activeGroup, dbSearchQuery, t]);

  // 특정 조 업데이트 헬퍼
  const updateSingleGroup = useCallback(
    (groupId, updaterFn) => {
      const next = sessions.map((g) => {
        if (g.id !== groupId) return g;
        return typeof updaterFn === 'function' ? updaterFn(g) : { ...g, ...updaterFn };
      });
      updateLeagueSessions(next);
    },
    [sessions, updateLeagueSessions]
  );

  // 새 조 추가
  const handleAddGroup = () => {
    if (!isAdmin) return;
    const trimmed = newGroupName.trim();
    if (!trimmed) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }
    const newId = `g_${Date.now()}`;
    const nextGroup = {
      id: newId,
      name: trimmed,
      players: [],
      matches: [],
      tieBreakers: {},
      isLocked: false
    };
    updateLeagueSessions([...sessions, nextGroup]);
    setActiveGroupId(newId);
    setViewMode('setup');
    setNewGroupName('');
    setShowAddGroupModal(false);
  };

  // 조 삭제
  const handleDeleteGroup = (targetGroup) => {
    if (!isAdmin || !targetGroup || sessions.length <= 1) return;
    if (targetGroup.isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const doRemove = () => {
      const remaining = sessions.filter((g) => g.id !== targetGroup.id);
      updateLeagueSessions(remaining);
      if (activeGroupId === targetGroup.id && remaining.length > 0) {
        setActiveGroupId(remaining[0].id);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`[${targetGroup.name}] 조를 삭제하시겠습니까?`)) {
        doRemove();
      }
    } else {
      Alert.alert(t('delGroup'), `[${targetGroup.name}] 조를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doRemove }
      ]);
    }
  };

  // 선수 조 편성 추가/제거
  const handleTogglePlayerInGroup = (playerName) => {
    if (!isAdmin || !activeGroup) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const currentList = activeGroup.players || [];
    if (currentList.includes(playerName)) {
      updateSingleGroup(activeGroup.id, {
        players: currentList.filter((p) => p !== playerName)
      });
    } else {
      if (currentList.length >= 20) {
        Alert.alert(t('notice'), t('leagueMaxError'));
        return;
      }
      updateSingleGroup(activeGroup.id, {
        players: [...currentList, playerName]
      });
    }
  };

  // 현재 조 명단 템플릿 저장
  const handleSaveRosterTemplate = () => {
    if (!isAdmin || !activeGroup) return;
    const currentPlayers = activeGroup.players || [];
    if (currentPlayers.length === 0) {
      Alert.alert(t('notice'), t('saveListEmpty'));
      return;
    }
    const list = Array.isArray(savedTemplates) ? savedTemplates : [];
    if (list.length >= 10) {
      Alert.alert(t('notice'), t('saveListMax'));
      return;
    }
    const title = saveListName.trim() || `${activeGroup.name} (${currentPlayers.length}명)`;
    const nextTpl = [
      ...list,
      {
        id: `tpl_${Date.now()}`,
        name: title,
        players: [...currentPlayers],
        createdAt: Date.now()
      }
    ];
    updateSavedTemplates(nextTpl);
    setSaveListName('');
    setShowSaveListModal(false);
    Alert.alert(t('saveSuccess'), t('saveListSuccess'));
  };

  // 저장된 명단 템플릿 불러오기
  const handleLoadRosterTemplate = (tpl) => {
    if (!isAdmin || !activeGroup || !tpl) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const applyLoad = () => {
      updateSingleGroup(activeGroup.id, {
        players: [...(tpl.players || [])],
        matches: [],
        tieBreakers: {}
      });
      setShowLoadListModal(false);
      Alert.alert(t('notice'), t('loadGroupSuccess'));
    };

    if (hasMatches) {
      if (Platform.OS === 'web') {
        if (window.confirm(`${t('matchWarningTitle')}\n${t('matchWarningDesc')}`)) {
          applyLoad();
        }
      } else {
        Alert.alert(t('matchWarningTitle'), t('matchWarningDesc'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: applyLoad }
        ]);
      }
    } else {
      applyLoad();
    }
  };

  // 저장된 명단 템플릿 삭제
  const handleDeleteTemplate = (tplId) => {
    const doDel = () => {
      const next = (savedTemplates || []).filter((item) => item.id !== tplId);
      updateSavedTemplates(next);
    };
    if (Platform.OS === 'web') {
      if (window.confirm(t('deleteBracketMsg'))) {
        doDel();
      }
    } else {
      Alert.alert(t('deleteBracketTitle'), t('deleteBracketMsg'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('delete'), style: 'destructive', onPress: doDel }
      ]);
    }
  };

  // 리그전 대진표 생성 및 경기 시작
  const handleGenerateMatches = () => {
    if (!isAdmin || !activeGroup) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const players = activeGroup.players || [];
    if (players.length < 3) {
      Alert.alert(t('notice'), t('minPlayersReq'));
      return;
    }
    if (players.length > 20) {
      Alert.alert(t('notice'), t('leagueMaxError'));
      return;
    }

    const executeGen = () => {
      const generatedMatches = buildFairLeagueSchedule(players);
      updateSingleGroup(activeGroup.id, {
        matches: generatedMatches,
        tieBreakers: {}
      });
      setViewMode('board');
    };

    const hasScored = (activeGroup.matches || []).some(
      (m) => m.completed || m.s1 !== '' || m.s2 !== ''
    );
    if (hasScored) {
      if (Platform.OS === 'web') {
        if (window.confirm(`${t('matchWarningTitle')}\n${t('matchWarningDesc')}`)) {
          executeGen();
        }
      } else {
        Alert.alert(t('matchWarningTitle'), t('matchWarningDesc'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: executeGen }
        ]);
      }
    } else {
      executeGen();
    }
  };

  // 현재 조 초기화
  const handleResetGroup = () => {
    if (!isAdmin || !activeGroup) return;
    if (isLocked) {
      Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const doReset = () => {
      updateSingleGroup(activeGroup.id, {
        players: [],
        matches: [],
        tieBreakers: {}
      });
      setViewMode('setup');
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        doReset();
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        { text: t('reset'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  // 대진표 잠금 토글
  const handleToggleLock = () => {
    if (!isAdmin || !activeGroup) return;
    updateSingleGroup(activeGroup.id, { isLocked: !isLocked });
  };

  // 경기별 빠른 조회 맵 (p1__VS__p2)
  const matchMap = useMemo(() => {
    const map = {};
    (activeGroup?.matches || []).forEach((m) => {
      map[getMatchKey(m.p1, m.p2)] = m;
    });
    return map;
  }, [activeGroup]);

  // 실시간 상세 순위 계산
  const standings = useMemo(() => {
    if (!activeGroup) return [];
    return calculateStandingsData(
      activeGroup.players || [],
      activeGroup.matches || [],
      rankingSystem,
      matchMap,
      activeGroup.tieBreakers || {}
    );
  }, [activeGroup, rankingSystem, matchMap]);

  // 순위 맵 (교차표 우측 순위 열 표시용)
  const rankByPlayer = useMemo(() => {
    const map = {};
    standings.forEach((row) => {
      map[row.name] = row;
    });
    return map;
  }, [standings]);

  // 동률 발생 여부 확인 (동일 rank가 2명 이상 존재하는지 검사)
  const tiedPlayers = useMemo(() => {
    const rankCounts = {};
    standings.forEach((row) => {
      rankCounts[row.rank] = (rankCounts[row.rank] || 0) + 1;
    });
    return standings.filter((row) => rankCounts[row.rank] > 1);
  }, [standings]);

  // 교차표 표시용 선수 순서 정렬 ('order' | 'name' | 'class')
  const displayPlayersOrder = useMemo(() => {
    const base = [...(activeGroup?.players || [])];
    if (sortMode === 'name') {
      return base.sort((a, b) => {
        const cleanA = a.replace(/^\d+/, '');
        const cleanB = b.replace(/^\d+/, '');
        return cleanA.localeCompare(cleanB, 'ko');
      });
    }
    if (sortMode === 'class') {
      return sortPlayers(base);
    }
    return base;
  }, [activeGroup, sortMode]);

  // 점수 입력 핸들러 (원자적 병합 저장 호출)
  const handleScoreChange = (match, side, rawVal) => {
    if (!canScore || !activeGroup || isLocked) return;
    const cleaned = rawVal.replace(/[^0-9]/g, '').slice(0, 2);
    const nextS1 = side === 's1' ? cleaned : match.s1;
    const nextS2 = side === 's2' ? cleaned : match.s2;
    updateLeagueMatchScore(activeGroup.id, match.id, nextS1, nextS2);
  };

  // 동률 우선순위 지정
  const handleSetTieBreakerPriority = (playerName, priorityNum) => {
    if (!isAdmin || !activeGroup || isLocked) return;
    const nextTb = { ...(activeGroup.tieBreakers || {}) };
    if (priorityNum <= 0) {
      delete nextTb[playerName];
    } else {
      nextTb[playerName] = priorityNum;
    }
    updateSingleGroup(activeGroup.id, { tieBreakers: nextTb });
  };

  // 뷰 이미지 저장 유틸 (웹 다운로드 / 모바일 갤러리 저장)
  const saveSingleRefAsImage = async (targetRef, filePrefix) => {
    try {
      if (Platform.OS === 'web') {
        const uri = await captureRef(targetRef, { format: 'png', quality: 1 });
        const link = document.createElement('a');
        link.href = uri;
        link.download = `${filePrefix}_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
        return;
      }

      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(t('needPermission'), t('permissionDesc'));
        return;
      }
      const uri = await captureRef(targetRef, { format: 'png', quality: 1 });
      await MediaLibrary.saveToLibraryAsync(uri);
      Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
    } catch (e) {
      console.error('League image capture error:', e);
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  // 개별 경기 심판 기록지 1장씩 일괄 저장
  const handleSaveIndividualScorecards = async () => {
    const matches = activeGroup?.matches || [];
    if (matches.length === 0) {
      Alert.alert(t('notice'), t('noMatchToSave'));
      return;
    }

    try {
      if (Platform.OS !== 'web') {
        const { status } = await MediaLibrary.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
      }

      let savedCount = 0;
      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const cardRef = individualCardRefs.current[m.id];
        if (!cardRef) continue;
        const uri = await captureRef(cardRef, { format: 'png', quality: 1 });
        if (Platform.OS === 'web') {
          const link = document.createElement('a');
          link.href = uri;
          link.download = `${activeGroup.name}_제${m.matchNum || i + 1}경기_기록지.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          await MediaLibrary.saveToLibraryAsync(uri);
        }
        savedCount += 1;
      }

      setShowExportModal(false);
      Alert.alert(t('saveSuccess'), t('individualSaveDone', { count: savedCount }));
    } catch (e) {
      console.error('Individual scorecards save error:', e);
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  // 현재 조 순위 텍스트 공유/복사
  const handleShareLeagueStandings = async () => {
    if (!activeGroup || standings.length === 0) return;
    const lines = standings
      .map((row) =>
        t('leagueRankLine', {
          rank: row.rank,
          name: row.name,
          win: row.win,
          lose: row.lose,
          pts: row.scoreSum
        })
      )
      .join('\n');
    const textBody = t('leagueResultText', { groupName: activeGroup.name, text: lines });

    setShowExportModal(false);
    if (Platform.OS === 'web') {
      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(textBody);
        }
        Alert.alert(t('exportSuccess'), textBody);
      } catch (e) {
        Alert.alert(activeGroup.name, textBody);
      }
    } else {
      try {
        await Share.share({ message: textBody });
      } catch (e) {}
    }
  };

  if (!activeGroup) {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => setScreen('Home')}>
            <Text style={styles.backBtn}>{t('backToMain')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('leagueTitle')}</Text>
          <View style={{ width: 50 }} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screenContainer}>
      {/* 상단 헤더 */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {effectiveView === 'setup'
            ? t('prelimSetup')
            : t('boardTitle', { groupName: activeGroup.name })}
        </Text>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {isAdmin && effectiveView === 'setup' && hasMatches && (
            <TouchableOpacity
              onPress={() => setViewMode('board')}
              style={{ backgroundColor: '#1A73E8', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8 }}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 12 }}>
                {t('enterBoardBtn', { groupName: activeGroup.name })}
              </Text>
            </TouchableOpacity>
          )}
          {isAdmin && effectiveView === 'board' && (
            <TouchableOpacity
              onPress={() => {
                if (isLocked) {
                  Alert.alert(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
                  return;
                }
                setViewMode('setup');
              }}
              style={{ backgroundColor: '#eef2f6', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8 }}
            >
              <Text style={{ color: '#1A73E8', fontWeight: 'bold', fontSize: 12 }}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* 조 선택 탭 바 */}
      <View style={{ backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#e0e0e0' }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 9, gap: 8, alignItems: 'center' }}
        >
          {sessions.map((g) => {
            const isCurr = g.id === activeGroup.id;
            return (
              <TouchableOpacity
                key={g.id}
                onPress={() => {
                  setActiveGroupId(g.id);
                  setViewMode('auto');
                }}
                style={[styles.groupTabBtn, isCurr && styles.groupTabBtnActive]}
              >
                <Text style={[styles.groupTabText, isCurr && styles.groupTabTextActive]}>
                  {g.isLocked ? '🔒 ' : ''}{g.name} ({(g.players || []).length})
                </Text>
              </TouchableOpacity>
            );
          })}

          {isAdmin && (
            <TouchableOpacity
              onPress={() => {
                setNewGroupName('');
                setShowAddGroupModal(true);
              }}
              style={[styles.groupTabBtn, { backgroundColor: '#e8f0fe', borderColor: '#1A73E8' }]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>{t('addGroup')}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            onPress={() => setShowSummaryModal(true)}
            style={[styles.groupTabBtn, { backgroundColor: '#fff8e1', borderColor: '#fbc02d' }]}
          >
            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#f57f17' }}>{t('summaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* 잠금 배너 표시 */}
      {isLocked && (
        <View style={styles.lockedBannerBox}>
          <Text style={styles.lockedBannerText}>{t('bracketLockedBanner')}</Text>
        </View>
      )}

      {/* ========================================== */}
      {/* A. 관리자용 리그전 조 편성 화면              */}
      {/* ========================================== */}
      {effectiveView === 'setup' && isAdmin ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 90 }} keyboardShouldPersistTaps="handled">
          {/* 1. 순위 산정 기준 설정 */}
          <View style={styles.cardBox}>
            <Text style={[styles.sectionTitle, { marginBottom: 10 }]}>{t('rankingCriteria')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                onPress={() => updateRankingSystem('points')}
                style={[styles.modeToggleBtn, rankingSystem === 'points' && styles.modeToggleBtnActive]}
              >
                <Text
                  style={[styles.modeToggleText, rankingSystem === 'points' && styles.modeToggleTextActive]}
                >
                  {t('byPoints')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => updateRankingSystem('wins')}
                style={[styles.modeToggleBtn, rankingSystem === 'wins' && styles.modeToggleBtnActive]}
              >
                <Text
                  style={[styles.modeToggleText, rankingSystem === 'wins' && styles.modeToggleTextActive]}
                >
                  {t('byWins')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 2. 현재 조 선수 편성 카드 */}
          <View style={styles.cardBox}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 6,
                marginBottom: 10
              }}
            >
              <Text style={styles.sectionTitle}>
                {t('groupSetupTitle', {
                  groupName: activeGroup.name,
                  count: (activeGroup.players || []).length
                })}
              </Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity
                  onPress={() => setShowLoadListModal(true)}
                  style={styles.toolChipBtn}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>{t('loadSavedBtn')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setSaveListName('');
                    setShowSaveListModal(true);
                  }}
                  style={styles.toolChipBtn}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>{t('saveGroupBtn')}</Text>
                </TouchableOpacity>
                {sessions.length > 1 && (
                  <TouchableOpacity
                    onPress={() => handleDeleteGroup(activeGroup)}
                    style={[styles.toolChipBtn, { backgroundColor: '#fff5f5', borderColor: '#f5c2c7' }]}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#D93025' }}>{t('delGroup')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* 공용 선수 DB에서 선택 */}
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#444', marginBottom: 4 }}>
              {t('selectFromDb')}
            </Text>
            <Text style={{ fontSize: 11, color: '#777', marginBottom: 8 }}>{t('swipeInstruction')}</Text>

            <TextInput
              style={[
                styles.input,
                {
                  flex: 0,
                  backgroundColor: '#f9f9f9',
                  borderRadius: 8,
                  paddingHorizontal: 10,
                  height: 38,
                  marginBottom: 10
                }
              ]}
              placeholder={t('searchPlayerPlaceholder')}
              placeholderTextColor="#999"
              value={dbSearchQuery}
              onChangeText={setDbSearchQuery}
            />

            {availablePlayersForGroup.length === 0 ? (
              <Text style={{ fontSize: 12, color: '#888', paddingVertical: 10 }}>{t('noMorePlayers')}</Text>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={true}
                contentContainerStyle={{ gap: 8, paddingVertical: 6 }}
              >
                {availablePlayersForGroup.map((p) => (
                  <TouchableOpacity
                    key={p.name}
                    onPress={() => handleTogglePlayerInGroup(p.name)}
                    style={styles.playerChipAvail}
                  >
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8' }}>+ {p.name}</Text>
                    {p.club !== DEFAULT_CLUB_KEY && (
                      <Text style={{ fontSize: 10, color: '#666', marginTop: 2 }}>{p.club}</Text>
                    )}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}

            {/* 확정된 현재 조 선수 명단 */}
            <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#188038', marginTop: 14, marginBottom: 8 }}>
              {t('confirmedPlayers', {
                groupName: activeGroup.name,
                count: (activeGroup.players || []).length
              })}
            </Text>

            {(activeGroup.players || []).length === 0 ? (
              <View style={{ padding: 18, backgroundColor: '#f8f9fa', borderRadius: 8, alignItems: 'center' }}>
                <Text style={{ fontSize: 12, color: '#888' }}>{t('noSelectedPlayers')}</Text>
              </View>
            ) : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(activeGroup.players || []).map((pName, idx) => (
                  <TouchableOpacity
                    key={pName}
                    onPress={() => handleTogglePlayerInGroup(pName)}
                    style={styles.playerChipSelected}
                  >
                    <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#188038' }}>
                      {idx + 1}. {pName} ✕
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* 하단 대진표 생성 및 초기화 버튼 */}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 2, backgroundColor: '#1A73E8' }]}
                onPress={handleGenerateMatches}
              >
                <Text style={styles.genBtnText}>{t('genMatchesBtn')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  backgroundColor: '#fff5f5',
                  borderWidth: 1,
                  borderColor: '#f5c2c7',
                  borderRadius: 10,
                  justifyContent: 'center',
                  alignItems: 'center'
                }}
                onPress={handleResetGroup}
              >
                <Text style={{ color: '#EA4335', fontWeight: 'bold', fontSize: 14 }}>{t('resetBoardBtn')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      ) : (
        /* ========================================== */
        /* B. 리그전 현황판 · 점수 입력 · 순위표 화면     */
        /* ========================================== */
        <View style={{ flex: 1 }}>
          {/* 상단 도구 모음 */}
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 6,
              padding: 10,
              backgroundColor: '#f8f9fa',
              borderBottomWidth: 1,
              borderColor: '#e0e0e0',
              alignItems: 'center'
            }}
          >
            <TouchableOpacity
              onPress={() => setIsColorMode((v) => !v)}
              style={[styles.toolChipBtn, isColorMode && { backgroundColor: '#e8f0fe', borderColor: '#1A73E8' }]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold', color: isColorMode ? '#1A73E8' : '#444' }}>
                {isColorMode ? t('colorOn') : t('colorOff')}
              </Text>
            </TouchableOpacity>

            {/* 정렬 기준 순환 토글 */}
            {hasMatches && (
              <TouchableOpacity
                onPress={() =>
                  setSortMode((prev) => (prev === 'order' ? 'name' : prev === 'name' ? 'class' : 'order'))
                }
                style={styles.toolChipBtn}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#333' }}>
                  🔃 {sortMode === 'order' ? t('sortOrder') : sortMode === 'name' ? t('sortName') : t('sortClass')}
                </Text>
              </TouchableOpacity>
            )}

            {hasMatches && (
              <TouchableOpacity
                onPress={() => setShowExportModal(true)}
                style={[styles.toolChipBtn, { backgroundColor: '#e8f0fe', borderColor: '#1A73E8' }]}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>{t('saveResultImage')}</Text>
              </TouchableOpacity>
            )}

            {canScore && hasMatches && (
              <TouchableOpacity
                onPress={() => Alert.alert(t('saveSuccess'), t('saveProgressMsg'))}
                style={styles.toolChipBtn}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#188038' }}>{t('saveProgress')}</Text>
              </TouchableOpacity>
            )}

            {isAdmin && hasMatches && (
              <>
                <TouchableOpacity
                  onPress={handleToggleLock}
                  style={[
                    styles.toolChipBtn,
                    {
                      backgroundColor: isLocked ? '#fff5f5' : '#eaf3de',
                      borderColor: isLocked ? '#D93025' : '#81C784'
                    }
                  ]}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: isLocked ? '#D93025' : '#2E7D32' }}>
                    {isLocked
                      ? locale === 'en'
                        ? '🔓 Unlock'
                        : '🔓 잠금 해제'
                      : locale === 'en'
                      ? '🔒 Lock Bracket'
                      : '🔒 대진 잠금'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleResetGroup}
                  style={[styles.toolChipBtn, { backgroundColor: '#fff5f5', borderColor: '#f5c2c7' }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#EA4335' }}>{t('resetBoardBtn')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>

          {!hasMatches ? (
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
              <Text style={{ fontSize: 40, marginBottom: 12 }}>🔄</Text>
              <Text style={{ fontSize: 15, color: '#555', textAlign: 'center', lineHeight: 23, fontWeight: 'bold' }}>
                {t('waitingLeagueStart', { groupName: activeGroup.name })}
              </Text>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
              {/* 1. 교차표 현황판 */}
              <View style={styles.cardBox}>
                <Text style={[styles.sectionTitle, { marginBottom: 10 }]}>
                  📊 {t('leagueBoardTitle', { groupName: activeGroup.name })}
                </Text>

                <ScrollView horizontal showsHorizontalScrollIndicator={true}>
                  <View
                    ref={matrixCaptureRef}
                    collapsable={false}
                    style={{ backgroundColor: '#fff', padding: 6 }}
                  >
                    {/* 테이블 헤더 */}
                    <View style={{ flexDirection: 'row', borderTopWidth: 1.5, borderLeftWidth: 1.5, borderColor: '#333' }}>
                      <View style={[styles.matrixHeaderCell, { width: 92 }]}>
                        <Text style={{ fontWeight: 'bold', fontSize: 12, color: '#222' }}>{t('player')}</Text>
                      </View>
                      {displayPlayersOrder.map((colP, cIdx) => (
                        <View key={`col_${cIdx}`} style={[styles.matrixHeaderCell, { width: 64 }]}>
                          <Text
                            style={{
                              fontWeight: 'bold',
                              fontSize: 11,
                              color: getColorForPlayer(colP, isColorMode),
                              textAlign: 'center'
                            }}
                            numberOfLines={1}
                          >
                            {colP}
                          </Text>
                        </View>
                      ))}
                      <View style={[styles.matrixHeaderCell, { width: 62, backgroundColor: '#e8f0fe' }]}>
                        <Text style={{ fontWeight: 'bold', fontSize: 11, color: '#1A73E8' }}>{t('winLose')}</Text>
                      </View>
                      <View style={[styles.matrixHeaderCell, { width: 52, backgroundColor: '#e8f0fe' }]}>
                        <Text style={{ fontWeight: 'bold', fontSize: 11, color: '#1A73E8' }}>{t('points')}</Text>
                      </View>
                      <View style={[styles.matrixHeaderCell, { width: 48, backgroundColor: '#fff8e1' }]}>
                        <Text style={{ fontWeight: 'bold', fontSize: 11, color: '#e37400' }}>{t('rank')}</Text>
                      </View>
                    </View>

                    {/* 테이블 본문 행 */}
                    {displayPlayersOrder.map((rowP, rIdx) => {
                      const statRow = rankByPlayer[rowP] || { win: 0, lose: 0, scoreSum: 0, rank: '-' };
                      return (
                        <View
                          key={`row_${rIdx}`}
                          style={{ flexDirection: 'row', borderLeftWidth: 1.5, borderColor: '#333' }}
                        >
                          <View style={[styles.matrixCell, { width: 92, backgroundColor: '#f8f9fa' }]}>
                            <Text
                              style={{
                                fontWeight: 'bold',
                                fontSize: 12,
                                color: getColorForPlayer(rowP, isColorMode)
                              }}
                              numberOfLines={1}
                            >
                              {rowP}
                            </Text>
                          </View>

                          {displayPlayersOrder.map((colP, cIdx) => {
                            if (rowP === colP) {
                              return (
                                <View key={`cell_${rIdx}_${cIdx}`} style={[styles.matrixDiagCell, { width: 64 }]}>
                                  <Text style={{ color: '#999', fontSize: 11 }}>—</Text>
                                </View>
                              );
                            }
                            const m = matchMap[getMatchKey(rowP, colP)];
                            let displayScore = '';
                            let cellColor = '#333';
                            let cellWeight = 'normal';

                            if (m && (m.completed || m.s1 !== '' || m.s2 !== '')) {
                              const myScore = m.p1 === rowP ? m.s1 : m.s2;
                              const oppScore = m.p1 === rowP ? m.s2 : m.s1;
                              displayScore = `${myScore || 0}:${oppScore || 0}`;
                              const myNum = parseInt(myScore || '0', 10);
                              const oppNum = parseInt(oppScore || '0', 10);
                              if (myNum > oppNum) {
                                cellColor = '#1A73E8';
                                cellWeight = 'bold';
                              } else if (myNum < oppNum) {
                                cellColor = '#EA4335';
                              }
                            }

                            return (
                              <View key={`cell_${rIdx}_${cIdx}`} style={[styles.matrixCell, { width: 64 }]}>
                                <Text style={{ fontSize: 12, color: cellColor, fontWeight: cellWeight }}>
                                  {displayScore}
                                </Text>
                              </View>
                            );
                          })}

                          <View style={[styles.matrixCell, { width: 62 }]}>
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#222' }}>
                              {statRow.win}-{statRow.lose}
                            </Text>
                          </View>
                          <View style={[styles.matrixCell, { width: 52 }]}>
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#1A73E8' }}>
                              {statRow.scoreSum}
                            </Text>
                          </View>
                          <View style={[styles.matrixCell, { width: 48, backgroundColor: '#fffdf5' }]}>
                            <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#e37400' }}>
                              {statRow.rank}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </ScrollView>
              </View>

              {/* 2. 상세 순위표 (실시간) */}
              <View style={styles.cardBox}>
                <View
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 8,
                    marginBottom: 10
                  }}
                >
                  <Text style={styles.sectionTitle}>
                    {t('standingsTitle', { groupName: activeGroup.name })}
                  </Text>
                  {isAdmin && tiedPlayers.length > 0 && !isLocked && (
                    <TouchableOpacity
                      onPress={() => setShowTieBreakerModal(true)}
                      style={{
                        backgroundColor: '#fff3e0',
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: '#ffb74d'
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#e65100' }}>
                        {t('tieBreakerBtn')}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {tiedPlayers.length > 0 && (
                  <Text style={{ fontSize: 12, color: '#e65100', fontWeight: 'bold', marginBottom: 8 }}>
                    {t('tieNotice')}
                  </Text>
                )}

                <View ref={standingsCaptureRef} collapsable={false} style={{ backgroundColor: '#fff', padding: 4 }}>
                  <View style={styles.standingHeaderRow}>
                    <Text style={{ width: 44, fontWeight: 'bold', fontSize: 12, textAlign: 'center' }}>{t('rank')}</Text>
                    <Text style={{ flex: 1, fontWeight: 'bold', fontSize: 12 }}>{t('name')}</Text>
                    <Text style={{ width: 74, fontWeight: 'bold', fontSize: 12, textAlign: 'center' }}>{t('winLoss')}</Text>
                    <Text style={{ width: 54, fontWeight: 'bold', fontSize: 12, textAlign: 'center' }}>{t('totalPoints')}</Text>
                    <Text style={{ width: 54, fontWeight: 'bold', fontSize: 12, textAlign: 'center' }}>{t('diff')}</Text>
                  </View>

                  {standings.map((row) => (
                    <View key={row.name} style={styles.standingRow}>
                      <Text
                        style={{
                          width: 44,
                          fontWeight: 'bold',
                          fontSize: 13,
                          textAlign: 'center',
                          color: row.rank === 1 ? '#D93025' : row.rank === 2 ? '#1A73E8' : '#333'
                        }}
                      >
                        {row.rank}
                      </Text>
                      <Text
                        style={{
                          flex: 1,
                          fontWeight: 'bold',
                          fontSize: 13,
                          color: getColorForPlayer(row.name, isColorMode)
                        }}
                        numberOfLines={1}
                      >
                        {row.name}
                      </Text>
                      <Text style={{ width: 74, fontSize: 12, textAlign: 'center', color: '#333' }}>
                        {t('winLossFormat', { win: row.win, lose: row.lose })}
                      </Text>
                      <Text style={{ width: 54, fontSize: 12, fontWeight: 'bold', textAlign: 'center', color: '#1A73E8' }}>
                        {row.scoreSum}
                      </Text>
                      <Text style={{ width: 54, fontSize: 12, textAlign: 'center', color: '#555' }}>
                        {row.diff > 0 ? `+${row.diff}` : row.diff}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>

              {/* 3. 경기별 점수 입력 및 진행 현황 */}
              <View style={styles.cardBox}>
                <Text style={[styles.sectionTitle, { marginBottom: 12 }]}>
                  {canScore ? t('scoreBoard') : t('spectatorScoreBoard')}
                </Text>

                {(activeGroup.matches || []).map((m, idx) => {
                  const s1Num = parseInt(m.s1 || '0', 10);
                  const s2Num = parseInt(m.s2 || '0', 10);
                  const hasResult = m.completed || m.s1 !== '' || m.s2 !== '';
                  const p1Won = hasResult && s1Num > s2Num;
                  const p2Won = hasResult && s2Num > s1Num;

                  return (
                    <View
                      key={m.id || `match_${idx}`}
                      style={{
                        backgroundColor: hasResult ? '#f8fbff' : '#fff',
                        borderWidth: 1,
                        borderColor: hasResult ? '#c2dbff' : '#e0e0e0',
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 10
                      }}
                    >
                      <Text style={{ fontSize: 11, color: '#666', fontWeight: 'bold', marginBottom: 8 }}>
                        {t('matchNumber', { num: m.matchNum || idx + 1, ref: m.ref || '-' })}
                      </Text>

                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        {/* 선수 1 */}
                        <View style={{ flex: 1, alignItems: 'flex-start', paddingRight: 6 }}>
                          <Text
                            style={{
                              fontSize: 14,
                              fontWeight: p1Won ? 'bold' : '600',
                              color: getColorForPlayer(m.p1, isColorMode)
                            }}
                            numberOfLines={1}
                          >
                            {p1Won ? '👑 ' : ''}{m.p1}
                          </Text>
                        </View>

                        {/* 점수 입력 또는 조회 */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          {canScore && !isLocked ? (
                            <>
                              <TextInput
                                style={styles.scoreInputBox}
                                keyboardType="numeric"
                                maxLength={2}
                                placeholder="0"
                                placeholderTextColor="#bbb"
                                value={String(m.s1 ?? '')}
                                onChangeText={(val) => handleScoreChange(m, 's1', val)}
                              />
                              <Text style={{ fontWeight: 'bold', fontSize: 16, color: '#444' }}>:</Text>
                              <TextInput
                                style={styles.scoreInputBox}
                                keyboardType="numeric"
                                maxLength={2}
                                placeholder="0"
                                placeholderTextColor="#bbb"
                                value={String(m.s2 ?? '')}
                                onChangeText={(val) => handleScoreChange(m, 's2', val)}
                              />
                            </>
                          ) : (
                            <View
                              style={{
                                backgroundColor: '#f1f3f4',
                                paddingVertical: 6,
                                paddingHorizontal: 14,
                                borderRadius: 8
                              }}
                            >
                              <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#222' }}>
                                {hasResult ? `${m.s1 || 0} : ${m.s2 || 0}` : '- : -'}
                              </Text>
                            </View>
                          )}
                        </View>

                        {/* 선수 2 */}
                        <View style={{ flex: 1, alignItems: 'flex-end', paddingLeft: 6 }}>
                          <Text
                            style={{
                              fontSize: 14,
                              fontWeight: p2Won ? 'bold' : '600',
                              color: getColorForPlayer(m.p2, isColorMode)
                            }}
                            numberOfLines={1}
                          >
                            {m.p2}{p2Won ? ' 👑' : ''}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* 화면 외곽 오프스크린 렌더링: 심판 기록지(모아찍기 & 개별 저장용) */}
              <View
                style={{ position: 'absolute', left: -9999, top: 0, width: 760, backgroundColor: '#fff' }}
                pointerEvents="none"
              >
                <View
                  ref={allScorecardsCaptureRef}
                  collapsable={false}
                  style={{ backgroundColor: '#fff', padding: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}
                >
                  {(activeGroup.matches || []).map((m, idx) => (
                    <View
                      key={`print_${m.id || idx}`}
                      ref={(el) => {
                        if (el) individualCardRefs.current[m.id] = el;
                      }}
                      collapsable={false}
                      style={styles.scorecardPrintBox}
                    >
                      <Text style={{ fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginBottom: 3 }}>
                        {t('scorecardTitle', { groupName: activeGroup.name, num: m.matchNum || idx + 1 })}
                      </Text>
                      <Text style={{ fontSize: 11, textAlign: 'center', color: '#555', marginBottom: 8 }}>
                        {t('referee', { ref: m.ref || '-' })}
                      </Text>

                      <View style={{ borderWidth: 1, borderColor: '#333' }}>
                        <View style={{ flexDirection: 'row', backgroundColor: '#f1f3f4', borderBottomWidth: 1, borderColor: '#333' }}>
                          <Text style={[styles.scorecardCell, { flex: 2, fontWeight: 'bold' }]}>{t('name')}</Text>
                          {[1, 2, 3, 4, 5].map((sNum) => (
                            <Text key={sNum} style={[styles.scorecardCell, { flex: 1, fontWeight: 'bold' }]}>
                              {sNum}
                            </Text>
                          ))}
                          <Text style={[styles.scorecardCell, { flex: 1.2, fontWeight: 'bold' }]}>{t('sign')}</Text>
                        </View>

                        {[m.p1, m.p2].map((pName, pIdx) => (
                          <View
                            key={pIdx}
                            style={{
                              flexDirection: 'row',
                              borderBottomWidth: pIdx === 0 ? 1 : 0,
                              borderColor: '#333',
                              minHeight: 30,
                              alignItems: 'center'
                            }}
                          >
                            <Text style={[styles.scorecardCell, { flex: 2, fontWeight: 'bold' }]} numberOfLines={1}>
                              {pName}
                            </Text>
                            {[1, 2, 3, 4, 5].map((sNum) => (
                              <Text key={sNum} style={[styles.scorecardCell, { flex: 1 }]}>
                                {' '}
                              </Text>
                            ))}
                            <Text style={[styles.scorecardCell, { flex: 1.2 }]}> </Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            </ScrollView>
          )}
        </View>
      )}

      {/* 모달 1: 새 조 추가 */}
      <Modal visible={showAddGroupModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[
                styles.input,
                { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 16 }
              ]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={newGroupName}
              onChangeText={setNewGroupName}
              maxLength={25}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={() => setShowAddGroupModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={handleAddGroup}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('addBtn')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 모달 2: 현재 조 명단 저장 */}
      <Modal visible={showSaveListModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('saveBracketTitle')}</Text>
            <TextInput
              style={[
                styles.input,
                { flex: 0, width: '100%', backgroundColor: '#f9f9f9', borderRadius: 8, paddingHorizontal: 12, marginBottom: 16 }
              ]}
              placeholder={t('bracketNamePlaceholder')}
              placeholderTextColor="#999"
              value={saveListName}
              onChangeText={setSaveListName}
              maxLength={30}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={() => setShowSaveListModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={handleSaveRosterTemplate}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('save')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 모달 3: 저장된 조 명단 불러오기 */}
      <Modal visible={showLoadListModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22, maxHeight: '80%' }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 12 }]}>{t('loadBracketTitle')}</Text>
            <ScrollView style={{ maxHeight: 320 }}>
              {(savedTemplates || []).length === 0 ? (
                <Text style={{ textAlign: 'center', color: '#888', paddingVertical: 20 }}>
                  {t('noSavedBrackets')}
                </Text>
              ) : (
                (savedTemplates || []).map((tpl, idx) => (
                  <View
                    key={tpl.id || idx}
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingVertical: 10,
                      borderBottomWidth: 1,
                      borderColor: '#eee'
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={{ fontWeight: 'bold', fontSize: 14, color: '#222' }}>
                        {tpl.name || t('template', { index: idx + 1 })}
                      </Text>
                      <Text style={{ fontSize: 11, color: '#666', marginTop: 2 }}>
                        {(tpl.players || []).join(', ')}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      <TouchableOpacity
                        onPress={() => handleLoadRosterTemplate(tpl)}
                        style={{ backgroundColor: '#1A73E8', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 6 }}
                      >
                        <Text style={{ color: '#fff', fontSize: 12, fontWeight: 'bold' }}>{t('load')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteTemplate(tpl.id)}
                        style={{ backgroundColor: '#fff5f5', paddingVertical: 6, paddingHorizontal: 8, borderRadius: 6 }}
                      >
                        <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delete')}</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>
            <TouchableOpacity
              style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 14 }}
              onPress={() => setShowLoadListModal(false)}
            >
              <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 모달 4: 동률 순위 수동 결정 */}
      <Modal visible={showTieBreakerModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22, maxHeight: '82%' }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 6 }]}>{t('tieBreakerTitle')}</Text>
            <Text style={{ fontSize: 12, color: '#666', lineHeight: 18, marginBottom: 14 }}>
              {t('tieBreakerDesc')}
            </Text>

            <ScrollView style={{ maxHeight: 320 }}>
              {tiedPlayers.map((row) => {
                const currPrio = (activeGroup.tieBreakers || {})[row.name] || 0;
                return (
                  <View
                    key={row.name}
                    style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: '#eee' }}
                  >
                    <Text style={{ fontWeight: 'bold', fontSize: 14, color: '#222', marginBottom: 6 }}>
                      {row.name} ({t('winLossFormat', { win: row.win, lose: row.lose })} / {row.scoreSum}점)
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {[
                        { val: 0, label: t('tiePriorityNone') },
                        { val: 1, label: t('tiePriority1') },
                        { val: 2, label: t('tiePriority2') },
                        { val: 3, label: t('tiePriority3') },
                        { val: 4, label: t('tiePriority4') }
                      ].map((opt) => (
                        <TouchableOpacity
                          key={opt.val}
                          onPress={() => handleSetTieBreakerPriority(row.name, opt.val)}
                          style={{
                            paddingVertical: 5,
                            paddingHorizontal: 9,
                            borderRadius: 6,
                            backgroundColor: currPrio === opt.val ? '#1A73E8' : '#f1f3f4'
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: 'bold',
                              color: currPrio === opt.val ? '#fff' : '#444'
                            }}
                          >
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              style={{ backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 14 }}
              onPress={() => setShowTieBreakerModal(false)}
            >
              <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('close')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 모달 5: 저장 및 출력 옵션 선택 */}
      <Modal visible={showExportModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 22 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 17, marginBottom: 14 }]}>{t('selectSaveOption')}</Text>

            <TouchableOpacity
              style={styles.exportOptionBtn}
              onPress={() => {
                setShowExportModal(false);
                saveSingleRefAsImage(matrixCaptureRef, `${activeGroup.name}_현황판`);
              }}
            >
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                📊 {t('saveBoardImage')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.exportOptionBtn}
              onPress={() => {
                setShowExportModal(false);
                saveSingleRefAsImage(standingsCaptureRef, `${activeGroup.name}_순위표`);
              }}
            >
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', fontSize: 14 }}>
                🏅 {t('saveStandingsImage')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.exportOptionBtn}
              onPress={() => {
                setShowExportModal(false);
                saveSingleRefAsImage(allScorecardsCaptureRef, `${activeGroup.name}_전체심판기록지`);
              }}
            >
              <Text style={{ fontWeight: 'bold', color: '#188038', fontSize: 14 }}>
                🗂️ {t('saveAllScorecards')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.exportOptionBtn}
              onPress={handleSaveIndividualScorecards}
            >
              <Text style={{ fontWeight: 'bold', color: '#188038', fontSize: 14 }}>
                📄 {t('saveEachScorecard')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.exportOptionBtn}
              onPress={handleShareLeagueStandings}
            >
              <Text style={{ fontWeight: 'bold', color: '#333', fontSize: 14 }}>
                📋 {t('export')} (텍스트 공유/복사)
              </Text>
            </TouchableOpacity>

            {Platform.OS === 'web' && (
              <TouchableOpacity
                style={styles.exportOptionBtn}
                onPress={() => {
                  setShowExportModal(false);
                  if (typeof window !== 'undefined') window.print();
                }}
              >
                <Text style={{ fontWeight: 'bold', color: '#333', fontSize: 14 }}>{t('printBtn')}</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 8 }}
              onPress={() => setShowExportModal(false)}
            >
              <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 모달 6: 전체 조 상위권 요약 */}
      <Modal visible={showSummaryModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 20, width: '94%', maxWidth: 520, maxHeight: '85%' }]}>
            <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 12 }]}>{t('allGroupsSummary')}</Text>

            <ScrollView style={{ maxHeight: 420 }}>
              <View ref={summaryCaptureRef} collapsable={false} style={{ backgroundColor: '#fff', padding: 8 }}>
                {sessions.length === 0 ? (
                  <Text style={{ textAlign: 'center', color: '#888' }}>{t('noGroupsCreated')}</Text>
                ) : (
                  sessions.map((g) => {
                    const gMatchMap = {};
                    (g.matches || []).forEach((m) => {
                      gMatchMap[getMatchKey(m.p1, m.p2)] = m;
                    });
                    const gStandings = calculateStandingsData(
                      g.players || [],
                      g.matches || [],
                      rankingSystem,
                      gMatchMap,
                      g.tieBreakers || {}
                    );

                    return (
                      <View
                        key={g.id}
                        style={{
                          borderWidth: 1,
                          borderColor: '#d2e3fc',
                          borderRadius: 10,
                          padding: 12,
                          marginBottom: 10,
                          backgroundColor: '#f8fbff'
                        }}
                      >
                        <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8', marginBottom: 6 }}>
                          {g.name} ({(g.players || []).length}명)
                        </Text>
                        {gStandings.length === 0 ? (
                          <Text style={{ fontSize: 12, color: '#888' }}>{t('noPlayersRegistered')}</Text>
                        ) : (
                          gStandings.map((row) => (
                            <Text key={row.name} style={{ fontSize: 13, color: '#222', marginBottom: 3 }}>
                              {t('leagueRankLine', {
                                rank: row.rank,
                                name: row.name,
                                win: row.win,
                                lose: row.lose,
                                pts: row.scoreSum
                              })}
                            </Text>
                          ))
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={() => setShowSummaryModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('close')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1, backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center' }}
                onPress={() => saveSingleRefAsImage(summaryCaptureRef, '전체조_상위권요약')}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveSummaryImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 9. 리그전(조별 예선) 화면 (LeagueScreen) 끝까지






// Part 10. 전역 스타일시트 (StyleSheet)
// 주요 내용: 앱 전체 화면 레이아웃, 상단 헤더 및 권한 배지, 모달, 공용 선수 DB 카드 및 클럽 탭, 리그전 교차표·점수 입력·순위표·기록지, 토너먼트 브래킷 대진 카드 등 전체 UI 스타일 정의.

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#f4f6f9'
  },
  container: {
    flex: 1,
    backgroundColor: '#f4f6f9'
  },
  screenContainer: {
    flex: 1,
    backgroundColor: '#f4f6f9'
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#e0e0e0',
    elevation: 2
  },
  backBtn: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1A73E8',
    paddingVertical: 4,
    paddingRight: 8
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#202124',
    textAlign: 'center'
  },
  topAuthHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: '#e0e0e0'
  },
  headerActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6
  },
  headerActionBtn: {
    backgroundColor: '#f1f3f4',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#dadce0'
  },
  adminInfoBadge: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    maxWidth: 230
  },
  langSwitchBtnInline: {
    backgroundColor: '#f1f3f4',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#dadce0'
  },
  langSwitchText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#3c4043'
  },
  homeContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingBottom: 40
  },
  mainLogo: {
    fontSize: 56,
    marginBottom: 10
  },
  mainTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#202124'
  },
  dashboardLockSummaryPill: {
    backgroundColor: '#fff5f5',
    borderWidth: 1,
    borderColor: '#f5c2c7',
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 18,
    marginBottom: 22
  },
  dashboardLockSummaryText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#B91C1C'
  },
  menuBtn: {
    backgroundColor: '#34A853',
    paddingVertical: 18,
    paddingHorizontal: 20,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 14,
    elevation: 2
  },
  menuBtnText: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#fff'
  },
  manualMenuBtn: {
    width: '100%',
    backgroundColor: '#fff',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#dadce0'
  },
  manualMenuBtnText: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#3c4043'
  },
  manualContent: {
    padding: 18,
    paddingBottom: 80
  },
  manualSection: {
    marginBottom: 20
  },
  manualSectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#1A73E8',
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    paddingBottom: 6,
    marginBottom: 10
  },
  manualBox: {
    backgroundColor: '#fff',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    gap: 8
  },
  manualText: {
    fontSize: 14,
    color: '#333',
    lineHeight: 21
  },
  boldText: {
    fontWeight: 'bold',
    color: '#111'
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#202124'
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#444',
    marginBottom: 6
  },
  input: {
    flex: 1,
    height: 44,
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#222',
    backgroundColor: '#fff'
  },
  addBtn: {
    height: 44,
    backgroundColor: '#1A73E8',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14
  },
  addBtnText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 14
  },
  genBtn: {
    backgroundColor: '#1A73E8',
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center'
  },
  genBtnText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 15
  },
  modalBg: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16
  },
  modalBox: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 20,
    elevation: 5
  },
  clubTabChip: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: '#f1f3f4',
    borderWidth: 1,
    borderColor: '#dadce0'
  },
  clubTabChipActive: {
    backgroundColor: '#1A73E8',
    borderColor: '#1A73E8'
  },
  clubTabText: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#444'
  },
  clubTabTextActive: {
    color: '#fff'
  },
  playerDbCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0'
  },
  exportOptionBtn: {
    backgroundColor: '#f8f9fa',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    marginBottom: 8
  },
  groupTabBtn: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: '#f1f3f4',
    borderWidth: 1,
    borderColor: '#dadce0'
  },
  groupTabBtnActive: {
    backgroundColor: '#1A73E8',
    borderColor: '#1A73E8'
  },
  groupTabText: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#444'
  },
  groupTabTextActive: {
    color: '#fff'
  },
  lockedBannerBox: {
    backgroundColor: '#fff5f5',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderColor: '#f5c2c7'
  },
  lockedBannerText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#B91C1C',
    lineHeight: 17
  },
  cardBox: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 15,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    elevation: 1
  },
  modeToggleBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#f1f3f4',
    borderWidth: 1,
    borderColor: '#dadce0',
    alignItems: 'center'
  },
  modeToggleBtnActive: {
    backgroundColor: '#e8f0fe',
    borderColor: '#1A73E8'
  },
  modeToggleText: {
    fontSize: 13,
    fontWeight: 'bold',
    color: '#555'
  },
  modeToggleTextActive: {
    color: '#1A73E8'
  },
  toolChipBtn: {
    backgroundColor: '#fff',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#dadce0'
  },
  bracketMatchCard: {
    backgroundColor: '#fff',
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#dadce0',
    overflow: 'hidden',
    elevation: 1
  },
  bracketPlayerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 10,
    minHeight: 40
  },
  scorecardCell: {
    borderRightWidth: 1,
    borderColor: '#333',
    paddingVertical: 6,
    paddingHorizontal: 4,
    fontSize: 11,
    textAlign: 'center',
    color: '#222'
  },
  playerChipAvail: {
    backgroundColor: '#f8fbff',
    borderWidth: 1,
    borderColor: '#c2dbff',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center'
  },
  playerChipSelected: {
    backgroundColor: '#eaf3de',
    borderWidth: 1,
    borderColor: '#81c784',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12
  },
  matrixHeaderCell: {
    borderRightWidth: 1,
    borderBottomWidth: 1.5,
    borderColor: '#333',
    paddingVertical: 8,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f1f3f4'
  },
  matrixCell: {
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#333',
    paddingVertical: 8,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 36
  },
  matrixDiagCell: {
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: '#333',
    paddingVertical: 8,
    paddingHorizontal: 4,
    justifyContent: 'center',
    alignItems: 'center',
    minHeight: 36,
    backgroundColor: '#e9ecef'
  },
  scoreInputBox: {
    width: 44,
    height: 38,
    borderWidth: 1.5,
    borderColor: '#1A73E8',
    borderRadius: 8,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: 'bold',
    color: '#111',
    backgroundColor: '#fff'
  },
  standingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f1f3f4',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderTopWidth: 1,
    borderBottomWidth: 1.5,
    borderColor: '#ccc'
  },
  standingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    borderColor: '#eee'
  },
  scorecardPrintBox: {
    width: 356,
    backgroundColor: '#fff',
    borderWidth: 1.5,
    borderColor: '#222',
    borderRadius: 6,
    padding: 10
  }
});

// Part 10. 전역 스타일시트 (StyleSheet) 끝까지