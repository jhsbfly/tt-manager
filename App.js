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
    const hasRounds = roundsArr.length > 0;
    const { rounds, ...rest } = s;
    return {
      ...rest,
      roundsMap: serializeRoundsForFirestore(roundsArr),
      isCreated: hasRounds,
      isActive: hasRounds ? true : Boolean(s.isActive),
      isLocked: hasRounds ? true : Boolean(s.isLocked)
    };
  });
}

function deserializeTourneySessionsFromFirestore(rawSessions) {
  if (!Array.isArray(rawSessions)) return [];
  return rawSessions.map((s) => {
    const roundsArr = deserializeRoundsFromFirestore(s.rounds, s.roundsMap);
    const hasRounds = roundsArr.length > 0;
    return {
      ...s,
      rounds: roundsArr,
      isActive: hasRounds ? true : Boolean(s.isActive),
      isLocked: hasRounds ? true : Boolean(s.isLocked)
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

// 4-B. 최초 접속·인증 완료·탭 복귀(pageshow/visibilitychange/online)·재접속 시 최신 서버 정보 자동 반영 (중복 호출 방지 디바운스 포함)
  const lastSyncTimeRef = useRef(0);

  useEffect(() => {
    let cancelled = false;

    const runFreshSync = async (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      if (!force && now - lastSyncTimeRef.current < 3000) return;
      lastSyncTimeRef.current = now;

      await syncGlobalPlayersFromServer();
      if (!cancelled && activeTourneyId) {
        await syncActiveTourneyFromServer(activeTourneyId);
      }
    };

    runFreshSync(true);
    if (typeof auth.authStateReady === 'function') {
      auth
        .authStateReady()
        .then(() => {
          if (!cancelled) runFreshSync(true);
        })
        .catch(() => {});
    }

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        runFreshSync(false);
      }
    };
    const handlePageShow = () => {
      runFreshSync(false);
    };
    const handleOnline = () => {
      runFreshSync(true);
    };

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('pageshow', handlePageShow);
      window.addEventListener('online', handleOnline);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        runFreshSync(false);
      }
    });

    return () => {
      cancelled = true;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('pageshow', handlePageShow);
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
        await deleteDoc(doc(db, 'tournaments', item.id));
        setTournaments((prev) => prev.filter((tItem) => tItem.id !== item.id));

        // 하위 brackets 서브컬렉션 비동기 정리
        getDocs(collection(db, 'tournaments', item.id, 'brackets'))
          .then((bracketsSnap) => {
            if (bracketsSnap && !bracketsSnap.empty) {
              bracketsSnap.docs.forEach((bDoc) => {
                deleteDoc(doc(db, 'tournaments', item.id, 'brackets', bDoc.id)).catch(() => {});
              });
            }
          })
          .catch(() => {});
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

const TournamentMatchCard = React.memo(({ m, rIdx, mIdx, isFinal, canScore, onSelect }) => {
  const { t } = useContext(TranslationContext);
  if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) {
    return <View style={[styles.matchWrapper, { opacity: 0 }]} />;
  }

  const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
  const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
  const isDisabled = !canScore || m.p1 === 'WAITING' || m.p2 === 'WAITING' || m.p1 === 'BYE' || m.p2 === 'BYE';

  return (
    <View style={styles.matchWrapper}>
      <TouchableOpacity
        style={[styles.treeMatchCard, m.winner && { borderColor: '#34A853' }]}
        disabled={isDisabled}
        onPress={() => onSelect(rIdx, mIdx, m)}
      >
        <View style={[styles.playerSlot, m.winner === m.p1 && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[styles.treePlayerText, m.winner === m.p1 && { color: '#fff', fontWeight: 'bold' }]}
          >
            {p1Display}
          </Text>
        </View>
        <View style={styles.treeDivider} />
        <View style={[styles.playerSlot, m.winner === m.p2 && styles.winnerSlot]}>
          <Text
            numberOfLines={1}
            style={[styles.treePlayerText, m.winner === m.p2 && { color: '#fff', fontWeight: 'bold' }]}
          >
            {p2Display}
          </Text>
        </View>
      </TouchableOpacity>
      {!isFinal && <View style={styles.connectorLine} />}
    </View>
  );
});

// ==========================================
// 🏆 화면 4: 토너먼트 (본선 대진)
// ==========================================
function TournamentScreen({ setScreen }) {
  const { t, locale } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore, activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    tourneySessions,
    updateTourneySessions,
    rankingSystem
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState('t1');
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'bracket'
  const [syncStatus, setSyncStatus] = useState('saved'); // 'saving' | 'saved' | 'error'
  const [liveBracketDoc, setLiveBracketDoc] = useState(null);

  // 새 부서 추가 모달
  const [showAddDivModal, setShowAddDivModal] = useState(false);
  const [newDivName, setNewDivName] = useState('');

  // 승자 선택 및 1:1 기록지 모달
  const [selectedMatchInfo, setSelectedMatchInfo] = useState(null);
  const [isTourneySaveModal, setIsTourneySaveModal] = useState(false);

  const bracketCaptureRef = useRef(null);
  const scorecardCaptureRef = useRef(null);

  const sessions = Array.isArray(tourneySessions) ? tourneySessions : [];
  const baseActiveSession = useMemo(() => {
    if (sessions.length === 0) return null;
    return sessions.find((s) => s.id === activeSessionId) || sessions[0];
  }, [sessions, activeSessionId]);

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  // 관전 화면 및 다중 기기 실시간 동기화를 위한 부서 서브컬렉션 구독 (tournaments/{id}/brackets/{divisionKey})
  useEffect(() => {
    if (!activeTourneyId || !baseActiveSession?.name) {
      setLiveBracketDoc(null);
      return;
    }
    const divisionKey = baseActiveSession.name;
    const unsub = onSnapshot(
      doc(db, 'tournaments', activeTourneyId, 'brackets', divisionKey),
      (snap) => {
        if (snap.exists()) {
          setLiveBracketDoc(snap.data());
        } else {
          setLiveBracketDoc(null);
        }
      },
      () => {
        setLiveBracketDoc(null);
      }
    );
    return () => unsub();
  }, [activeTourneyId, baseActiveSession?.name]);

  // 메인 문서(tourneySessions)와 서브컬렉션(brackets/{division}) 병합하여 최신 라운드 보장
  const activeSession = useMemo(() => {
    if (!baseActiveSession) return null;
    const baseRounds = deserializeRoundsFromFirestore(baseActiveSession.rounds, baseActiveSession.roundsMap);
    if (liveBracketDoc && liveBracketDoc.division === baseActiveSession.name) {
      const subRounds = deserializeRoundsFromFirestore(liveBracketDoc.rounds, liveBracketDoc.roundsMap);
      if (subRounds.length > 0 && baseRounds.length === 0) {
        return {
          ...baseActiveSession,
          size: liveBracketDoc.size || baseActiveSession.size,
          entryList: Array.isArray(liveBracketDoc.entryList) ? liveBracketDoc.entryList : baseActiveSession.entryList,
          rounds: subRounds,
          isActive: true,
          isLocked: true
        };
      }
    }
    return {
      ...baseActiveSession,
      rounds: baseRounds
    };
  }, [baseActiveSession, liveBracketDoc]);

  const activeRounds = activeSession?.rounds || [];
  const hasBracket = activeRounds.length > 0;
  const isLocked = Boolean(activeSession?.isLocked || hasBracket);

  // 실제 표시 화면 결정 (비관리자 또는 대진표 생성 완료 시 기본적으로 대진표 화면 표시)
  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'bracket';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'bracket') return 'bracket';
    return hasBracket ? 'bracket' : 'setup';
  }, [isAdmin, viewMode, hasBracket]);

  const allPlayerNames = useMemo(() => {
    return sortPlayers(globalPlayers || []).map((p) => (typeof p === 'string' ? p : p.name));
  }, [globalPlayers]);

  // Firestore 이중 자동 저장 헬퍼 (tournaments/{id} + tournaments/{id}/brackets/{division})
  const saveTournamentBracket = useCallback(
    async (nextAllSessions, targetSession) => {
      if (!canScore || !activeTourneyId || !targetSession) return;
      setSyncStatus('saving');
      try {
        const division = targetSession.name;
        const roundsArr = deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap);
        const hasRounds = roundsArr.length > 0;
        const serializedSessions = serializeTourneySessionsForFirestore(nextAllSessions);

        await Promise.all([
          setDoc(
            doc(db, 'tournaments', activeTourneyId),
            {
              tourneySessions: serializedSessions,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'tournaments', activeTourneyId, 'brackets', division),
            {
              division,
              sessionId: targetSession.id,
              size: targetSession.size || 4,
              entryList: targetSession.entryList || [],
              roundsMap: serializeRoundsForFirestore(roundsArr),
              isCreated: hasRounds,
              isActive: hasRounds,
              isLocked: hasRounds,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          )
        ]);
        setSyncStatus('saved');
      } catch (e) {
        console.error('Tournament bracket auto-save error:', e);
        setSyncStatus('error');
      }
    },
    [canScore, activeTourneyId]
  );

  // 특정 세션 업데이트 헬퍼
  const updateSingleTourneySession = useCallback(
    (sessionId, updaterFn, persistToSubdoc = true) => {
      let updatedTarget = null;
      const nextSessions = sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const nextObj = typeof updaterFn === 'function' ? updaterFn(s) : { ...s, ...updaterFn };
        updatedTarget = nextObj;
        return nextObj;
      });
      updateTourneySessions(nextSessions);
      if (persistToSubdoc && updatedTarget) {
        saveTournamentBracket(nextSessions, updatedTarget);
      }
    },
    [sessions, updateTourneySessions, saveTournamentBracket]
  );

  // 수동 동기화 확인 버튼
  const handleManualSync = () => {
    if (!activeSession) return;
    saveTournamentBracket(sessions, activeSession);
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  // 새 부서(토너먼트 탭) 추가
  const handleAddDivision = () => {
    if (!isAdmin) return;
    const trimmed = newDivName.trim();
    if (!trimmed) {
      showNotice(t('notice'), t('enterName'));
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
    const nextSessions = [...sessions, newSession];
    updateTourneySessions(nextSessions);
    setActiveSessionId(newId);
    setViewMode('setup');
    setNewDivName('');
    setShowAddDivModal(false);
  };

  // 부서 삭제 (서브컬렉션 brackets/{division} 포함 정리)
  const handleDeleteDivision = (targetSession) => {
    if (!isAdmin || !targetSession || sessions.length <= 1) return;
    if (targetSession.isLocked || deserializeRoundsFromFirestore(targetSession.rounds, targetSession.roundsMap).length > 0) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    const doDeleteDiv = async () => {
      const remaining = sessions.filter((s) => s.id !== targetSession.id);
      updateTourneySessions(remaining);
      if (activeSessionId === targetSession.id && remaining.length > 0) {
        setActiveSessionId(remaining[0].id);
      }
      if (activeTourneyId && targetSession.name) {
        deleteDoc(doc(db, 'tournaments', activeTourneyId, 'brackets', targetSession.name)).catch(() => {});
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
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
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

    const imported = [];
    const maxLen = groupRankedLists.reduce((acc, arr) => Math.max(acc, arr.length), 0);
    for (let rankIdx = 0; rankIdx < maxLen; rankIdx++) {
      const orderedGroups = rankIdx % 2 === 0 ? groupRankedLists : [...groupRankedLists].reverse();
      orderedGroups.forEach((grpArr) => {
        if (grpArr[rankIdx] && !imported.includes(grpArr[rankIdx])) {
          imported.push(grpArr[rankIdx]);
        }
      });
    }

    if (imported.length < 2) {
      showNotice(t('notice'), t('noImportData'));
      return;
    }
    if (imported.length > 256) {
      showNotice(t('notice'), t('maxPlayersReq'));
      return;
    }

    const autoSeeds = {};
    imported.forEach((name, idx) => {
      autoSeeds[String(idx + 1)] = name;
    });

    updateSingleTourneySession(
      activeSession.id,
      {
        importMode: true,
        importedPlayers: imported,
        numPlayers: String(imported.length),
        numGroups: String(Math.max(1, groupRankedLists.length)),
        seeds: autoSeeds
      },
      false
    );

    showNotice(t('notice'), t('importSuccess', { count: imported.length }));
  };

  // 브래킷 크기 및 부전승 계산
  const bracketSize = useMemo(() => {
    const n = parseInt(activeSession?.numPlayers || '0', 10) || 0;
    if (n <= 4) return 4;
    if (n <= 8) return 8;
    if (n <= 16) return 16;
    if (n <= 32) return 32;
    if (n <= 64) return 64;
    if (n <= 128) return 128;
    return 256;
  }, [activeSession?.numPlayers]);

  const numByes = useMemo(
    () => Math.max(0, bracketSize - (parseInt(activeSession?.numPlayers || '0', 10) || 0)),
    [bracketSize, activeSession?.numPlayers]
  );

  // 대진표 생성 실행 (생성 후 즉시 Firestore 자동 저장 + 잠금 보호)
  const handleGenerateBracket = () => {
    if (!isAdmin || !activeSession) return;
    if (isLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }

    let participants = [];
    if (
      activeSession.importMode &&
      Array.isArray(activeSession.importedPlayers) &&
      activeSession.importedPlayers.length >= 2
    ) {
      participants = [...activeSession.importedPlayers];
    } else {
      const count = parseInt(activeSession.numPlayers || '0', 10);
      if (isNaN(count) || count < 2) {
        showNotice(t('notice'), t('minPlayersReq'));
        return;
      }
      if (count > 256) {
        showNotice(t('notice'), t('maxPlayersReq'));
        return;
      }

      const seedsObj = activeSession.seeds || {};
      const seededList = [];
      for (let i = 1; i <= count; i++) {
        const picked = seedsObj[String(i)];
        if (picked && picked !== 'UNSELECTED' && !seededList.includes(picked)) {
          seededList.push(picked);
        }
      }

      const remainingPool = shuffleArray(allPlayerNames.filter((name) => !seededList.includes(name)));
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
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }

    let targetSize = 2;
    while (targetSize < participants.length) {
      targetSize *= 2;
    }

    const seedOrder = getStandardBracketOrder(targetSize);
    const entryList = new Array(targetSize).fill('BYE');
    for (let i = 0; i < targetSize; i++) {
      const seedIdx = seedOrder[i] - 1;
      entryList[i] = seedIdx < participants.length ? participants[seedIdx] : 'BYE';
    }

    const initialRounds = [];
    let currentRoundSize = targetSize;
    while (currentRoundSize >= 2) {
      const matchCount = currentRoundSize / 2;
      const roundMatches = [];
      for (let i = 0; i < matchCount; i++) {
        if (currentRoundSize === targetSize) {
          const p1 = entryList[i * 2] || 'BYE';
          const p2 = entryList[i * 2 + 1] || 'BYE';
          let winner = null;
          if (p1 === 'BYE' && p2 === 'BYE') winner = 'BYE';
          else if (p1 !== 'BYE' && p2 === 'BYE') winner = p1;
          else if (p2 !== 'BYE' && p1 === 'BYE') winner = p2;
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1, p2, winner });
        } else {
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1: 'WAITING', p2: 'WAITING', winner: null });
        }
      }
      initialRounds.push(roundMatches);
      currentRoundSize /= 2;
    }

    // 1라운드 부전승 승자 자동 진출
    if (initialRounds.length > 1) {
      for (let i = 0; i < initialRounds[0].length; i++) {
        if (initialRounds[0][i].winner) {
          const nIdx = Math.floor(i / 2);
          const nPos = i % 2 === 0 ? 'p1' : 'p2';
          initialRounds[1][nIdx][nPos] = initialRounds[0][i].winner;
        }
      }
    }

    updateSingleTourneySession(
      activeSession.id,
      {
        size: targetSize,
        entryList,
        rounds: initialRounds,
        isActive: true,
        isLocked: true
      },
      true
    );
    setViewMode('bracket');
  };

  // 승자 선택 및 번복 (최고 관리자·운영자·진행자 가능)
  const handleSelectWinner = (winnerName) => {
    if (!canScore || !selectedMatchInfo || !winnerName || winnerName === 'WAITING' || winnerName === 'BYE') return;
    const newRounds = JSON.parse(JSON.stringify(activeRounds));
    const { rIdx, mIdx } = selectedMatchInfo;
    const oldWinner = newRounds[rIdx][mIdx].winner;

    let isDownstreamPlayed = false;
    if (oldWinner && oldWinner !== winnerName) {
      let tempR = rIdx + 1;
      let tempM = Math.floor(mIdx / 2);
      while (tempR < newRounds.length) {
        if (newRounds[tempR][tempM].winner === oldWinner) {
          isDownstreamPlayed = true;
          break;
        }
        tempM = Math.floor(tempM / 2);
        tempR++;
      }
    }

    const applyWin = () => {
      const processWin = (currentName, currentRIdx, currentMIdx) => {
        const prevWinner = newRounds[currentRIdx][currentMIdx].winner;
        newRounds[currentRIdx][currentMIdx].winner = currentName;

        if (prevWinner && prevWinner !== currentName) {
          let tempR = currentRIdx + 1;
          let tempM = Math.floor(currentMIdx / 2);
          let tempPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          while (tempR < newRounds.length) {
            if (newRounds[tempR][tempM][tempPos] === prevWinner) {
              newRounds[tempR][tempM][tempPos] = 'WAITING';
              if (newRounds[tempR][tempM].winner === prevWinner) {
                newRounds[tempR][tempM].winner = null;
              }
              tempPos = tempM % 2 === 0 ? 'p1' : 'p2';
              tempM = Math.floor(tempM / 2);
              tempR++;
            } else {
              break;
            }
          }
        }

        if (currentRIdx + 1 < newRounds.length) {
          const nIdx = Math.floor(currentMIdx / 2);
          const nPos = currentMIdx % 2 === 0 ? 'p1' : 'p2';
          newRounds[currentRIdx + 1][nIdx][nPos] = currentName;

          const nextMatch = newRounds[currentRIdx + 1][nIdx];
          if (nextMatch.p1 === 'BYE' && nextMatch.p2 !== 'BYE' && nextMatch.p2 !== 'WAITING') {
            processWin(nextMatch.p2, currentRIdx + 1, nIdx);
          } else if (nextMatch.p2 === 'BYE' && nextMatch.p1 !== 'BYE' && nextMatch.p1 !== 'WAITING') {
            processWin(nextMatch.p1, currentRIdx + 1, nIdx);
          }
        }
      };

      processWin(winnerName, rIdx, mIdx);
      updateSingleTourneySession(activeSession.id, { rounds: newRounds, isActive: true, isLocked: true }, true);
      setSelectedMatchInfo(null);
    };

    if (isDownstreamPlayed) {
      if (Platform.OS === 'web') {
        if (window.confirm('이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드 결과가 초기화됩니다. 계속하시겠습니까?')) {
          applyWin();
        }
      } else {
        Alert.alert('승자 번복 경고', '이미 상위 라운드가 진행 중입니다. 연관된 상위 라운드 결과가 초기화됩니다.', [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: applyWin }
        ]);
      }
    } else {
      applyWin();
    }
  };

  // 대진표 초기화 (운영자 전용 - 초기화 시에만 잠금 해제)
  const handleResetBracket = () => {
    if (!isAdmin || !activeSession) return;
    const doReset = () => {
      updateSingleTourneySession(
        activeSession.id,
        {
          rounds: [],
          entryList: [],
          isActive: false,
          isLocked: false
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

  // 이미지 저장
  const captureAndSaveImage = async (targetRef, isLarge = false) => {
    try {
      if (!targetRef?.current) return;
      Keyboard.dismiss();
      const localUri = await captureRef(targetRef, { format: 'png', quality: isLarge ? 0.5 : 0.85 });
      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `토너먼트_${activeSession?.name || '대진표'}_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (e) {
      showNotice(t('error'), t('saveFailed'));
    }
  };

  // 최종 결과 공유
  const handleShareTourneyResults = async () => {
    if (!hasBracket) return;
    const finalRound = activeRounds[activeRounds.length - 1];
    const semiRound = activeRounds.length > 1 ? activeRounds[activeRounds.length - 2] : null;
    if (!finalRound?.[0]?.winner) {
      showNotice(t('notice'), t('notFinished'));
      return;
    }
    const winner = finalRound[0].winner;
    const runnerUp = finalRound[0].p1 === winner ? finalRound[0].p2 : finalRound[0].p1;
    const thirds = [];
    if (semiRound) {
      semiRound.forEach((m) => {
        if (m?.winner) {
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          if (loser && loser !== 'WAITING' && loser !== 'BYE') thirds.push(loser);
        }
      });
    }
    const msg = t('tourneyResultText', {
      groupName: activeSession?.name || '',
      winner,
      runnerUp,
      thirds: thirds.join(', ') || t('none')
    });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard?.writeText(msg);
      showNotice(t('notice'), '최종 결과가 클립보드에 복사되었습니다.');
    } else {
      try {
        await Share.share({ message: msg });
      } catch (e) {}
    }
  };

  // ==========================================
  // 1) 대진표 실시간 보드 화면 (관전자·진행자·생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'bracket') {
    return (
      <View style={styles.screenContainer}>
        <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
            {t('bracketBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {canScore && (
              <TouchableOpacity
                onPress={handleManualSync}
                style={{
                  paddingVertical: 5,
                  paddingHorizontal: 9,
                  borderRadius: 12,
                  backgroundColor: syncStatus === 'error' ? '#fdeeea' : '#EAF3DE',
                  borderWidth: 1,
                  borderColor: syncStatus === 'error' ? '#EA4335' : '#81C784'
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: 'bold',
                    color: syncStatus === 'error' ? '#EA4335' : '#2E7D32'
                  }}
                >
                  {syncStatus === 'saving'
                    ? t('syncSaving')
                    : syncStatus === 'error'
                    ? t('syncError')
                    : t('syncSaved')}
                </Text>
              </TouchableOpacity>
            )}

            {isAdmin && hasBracket && (
              <TouchableOpacity onPress={handleResetBracket}>
                <Text style={[styles.backBtn, { color: '#EA4335' }]}>{t('reset')}</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* 상단 부서 전환 탭 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {hasBracket && isAdmin && (
          <View style={{ backgroundColor: '#FFF8E1', paddingVertical: 7, paddingHorizontal: 14, borderBottomWidth: 1, borderColor: '#FFE082' }}>
            <Text style={{ fontSize: 11, color: '#8D6E63', fontWeight: '600' }}>
              {t('bracketLockedBanner')}
            </Text>
          </View>
        )}

        {!hasBracket ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 25 }}>
              {t('waitingTourneyStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <>
            <ScrollView style={{ flex: 1, backgroundColor: '#fcfcfc' }}>
              <ScrollView horizontal contentContainerStyle={{ padding: 20, paddingBottom: 300 }}>
                <View ref={bracketCaptureRef} collapsable={false} style={styles.bracketBoard}>
                  <Text style={[styles.roundTitle, { fontSize: 17, marginBottom: 20, alignSelf: 'flex-start' }]}>
                    {t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size })}
                  </Text>
                  <View style={{ flexDirection: 'row' }}>
                    {activeRounds.map((round, rIdx) => {
                      const isFinal = rIdx === activeRounds.length - 1;
                      const roundName = isFinal
                        ? t('finals')
                        : t('roundOf', { size: Math.pow(2, activeRounds.length - rIdx) });
                      return (
                        <View key={`round-${rIdx}`} style={styles.roundColumn}>
                          <Text style={styles.roundTitle}>{roundName}</Text>
                          <View style={styles.matchesColumn}>
                            {round.map((m, mIdx) => (
                              <TournamentMatchCard
                                key={m ? m.id : `empty-${mIdx}`}
                                m={m}
                                rIdx={rIdx}
                                mIdx={mIdx}
                                isFinal={isFinal}
                                canScore={canScore}
                                onSelect={(r, mId, matchObj) => {
                                  if (!canScore) return;
                                  setSelectedMatchInfo({
                                    rIdx: r,
                                    mIdx: mId,
                                    p1: matchObj.p1,
                                    p2: matchObj.p2
                                  });
                                }}
                              />
                            ))}
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </ScrollView>
            </ScrollView>

            {/* 하단 결과 공유·저장·인쇄 바 */}
            <View
              style={{
                flexDirection: 'row',
                padding: 14,
                paddingBottom: Platform.OS === 'android' ? 50 : 25,
                backgroundColor: '#fff',
                borderTopWidth: 1,
                borderColor: '#eee'
              }}
            >
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={handleShareTourneyResults}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginHorizontal: 8 }]}
                onPress={() => setIsTourneySaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]}
                onPress={() => (Platform.OS === 'web' ? window.print() : showNotice('알림', 'PC 환경에서 인쇄할 수 있습니다.'))}
              >
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* 이미지 저장 모달 */}
        {isTourneySaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTourneySaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    captureAndSaveImage(bracketCaptureRef, activeSession?.size >= 64);
                    setIsTourneySaveModal(false);
                  }}
                >
                  <Text style={styles.exportListText}>📸 {t('saveFullImage')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsTourneySaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 승자 선택 및 1:1 경기 기록지 모달 */}
        {canScore && Boolean(selectedMatchInfo) && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setSelectedMatchInfo(null)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 18, textAlign: 'center' }}>
                  {t('selectWinner')}
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', width: '100%' }}>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => handleSelectWinner(selectedMatchInfo.p1)}>
                    <Text style={styles.winnerBtnText}>{selectedMatchInfo.p1}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => handleSelectWinner(selectedMatchInfo.p2)}>
                    <Text style={styles.winnerBtnText}>{selectedMatchInfo.p2}</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', marginTop: 26, justifyContent: 'center', alignItems: 'center', gap: 28 }}>
                  <TouchableOpacity onPress={() => setSelectedMatchInfo(null)}>
                    <Text style={{ color: '#888', fontSize: 15, fontWeight: 'bold' }}>{t('cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => captureAndSaveImage(scorecardCaptureRef, false)}>
                    <Text style={{ color: '#1A73E8', fontSize: 15, fontWeight: 'bold' }}>기록지 저장(출력)</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        {/* 숨겨진 1:1 기록지 캡처 뷰 */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={scorecardCaptureRef} collapsable={false} style={{ width: 400, backgroundColor: '#fff', padding: 20 }}>
            {selectedMatchInfo && hasBracket && (
              <View style={{ width: '100%', borderWidth: 2, borderColor: '#000', padding: 15, borderRadius: 10 }}>
                <Text style={{ fontSize: 20, fontWeight: 'bold', textAlign: 'center', marginBottom: 16 }}>
                  {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 14 }}>
                  <Text style={{ fontSize: 15, fontWeight: 'bold' }}>
                    {selectedMatchInfo.rIdx === activeRounds.length - 1
                      ? t('finals')
                      : t('roundOf', { size: Math.pow(2, activeRounds.length - selectedMatchInfo.rIdx) })}{' '}
                    - {selectedMatchInfo.mIdx + 1}경기
                  </Text>
                  <Text style={{ fontSize: 13 }}>{t('matchRefAndTable', { ref: '________' })}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 18 }}>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p1}</Text>
                  <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 10 }}>VS</Text>
                  <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{selectedMatchInfo.p2}</Text>
                </View>
                {[1, 2, 3, 4, 5].map((g) => (
                  <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
                    <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    <Text style={{ marginHorizontal: 14, fontSize: 16 }}>:</Text>
                    <View style={{ width: 60, height: 34, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                  </View>
                ))}
                <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 12, marginTop: 8, alignItems: 'center' }}>
                  <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                </View>
              </View>
            )}
          </View>
        </View>
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 토너먼트 설정 및 시드 배정 화면
  // ==========================================
  const totalCountNum = Math.min(256, Math.max(0, parseInt(activeSession?.numPlayers || '0', 10) || 0));

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1}>
          {t('tournamentSetupTitle', { groupName: activeSession?.name || '' })}
        </Text>
        {hasBracket ? (
          <TouchableOpacity onPress={() => setViewMode('bracket')}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('goToActiveGame')}</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 50 }} />
        )}
      </View>

      {/* 부서 탭 */}
      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => {
                setActiveSessionId(s.id);
                setViewMode('auto');
              }}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setShowAddDivModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="always">
        {isLocked && (
          <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 16 }}>
            <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
              {t('bracketLockedBanner')}
            </Text>
          </View>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>{t('basicInfo')}</Text>
          {sessions.length > 1 && !isLocked && (
            <TouchableOpacity onPress={() => handleDeleteDivision(activeSession)}>
              <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
            </TouchableOpacity>
          )}
        </View>

        <View style={styles.radioGroup}>
          <TouchableOpacity
            disabled={isLocked}
            style={[styles.radioBtn, activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => updateSingleTourneySession(activeSession.id, { importMode: true }, false)}
          >
            <Text style={[styles.radioText, activeSession?.importMode && styles.radioTextActive]}>
              {t('importLeague')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            disabled={isLocked}
            style={[styles.radioBtn, !activeSession?.importMode && styles.radioBtnActive]}
            onPress={() =>
              updateSingleTourneySession(activeSession.id, { importMode: false, importedPlayers: null, seeds: {} }, false)
            }
          >
            <Text style={[styles.radioText, !activeSession?.importMode && styles.radioTextActive]}>
              {t('manualSelect')}
            </Text>
          </TouchableOpacity>
        </View>

        {activeSession?.importMode && (
          <View style={{ backgroundColor: '#eef2f6', padding: 15, borderRadius: 8, marginBottom: 15 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
              <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginRight: 10 }}>{t('rankRange')}</Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankStart}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankStart: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text> ~ </Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0, width: 44, textAlign: 'center', padding: 5, minHeight: 36, backgroundColor: '#fff' }]}
                keyboardType="numeric"
                value={activeSession.rankEnd}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { rankEnd: v.replace(/[^0-9]/g, '') }, false)
                }
              />
              <Text style={{ marginLeft: 5 }}>{t('toRank')}</Text>
            </View>
            <TouchableOpacity
              disabled={isLocked}
              style={{ backgroundColor: isLocked ? '#aaa' : '#1A73E8', padding: 11, borderRadius: 6, alignItems: 'center' }}
              onPress={handleImportFromLeague}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('importBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeSession?.importedPlayers && activeSession?.importMode && (
          <View style={{ marginBottom: 15 }}>
            <Text style={styles.addingToClubHint}>
              {t('importedCount', { count: activeSession.importedPlayers.length })}
            </Text>
            <View style={[styles.tagWrap, { minHeight: 40 }]}>
              {activeSession.importedPlayers.map((p, idx) => (
                <View key={`imp-${p}-${idx}`} style={[styles.tag, { backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 12 }}>
                    {idx + 1}. {p}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {!activeSession?.importMode && (
          <>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('totalPlayers')}</Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={3}
                value={activeSession?.numPlayers || ''}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { numPlayers: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('prelimGroups')}</Text>
              <TextInput
                editable={!isLocked}
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={2}
                value={activeSession?.numGroups || ''}
                onChangeText={(v) =>
                  updateSingleTourneySession(activeSession.id, { numGroups: v.replace(/[^0-9]/g, '') }, false)
                }
              />
            </View>
          </>
        )}

        <Text style={styles.infoText}>{t('autoByeInfo', { size: bracketSize, byes: numByes })}</Text>

        {/* 시드 배정 (수동 설정 모드일 때 표시) */}
        {!activeSession?.importMode && totalCountNum >= 2 && totalCountNum <= 64 && (
          <View style={{ marginTop: 16 }}>
            <Text style={styles.sectionTitle}>{t('seedAssignment')}</Text>
            {Array.from({ length: totalCountNum }).map((_, idx) => {
              const seedNum = idx + 1;
              const currentSeedVal = activeSession?.seeds?.[String(seedNum)] || 'UNSELECTED';
              const usedNames = Object.entries(activeSession?.seeds || {})
                .filter(([k, val]) => k !== String(seedNum) && val && val !== 'UNSELECTED')
                .map(([, val]) => val);
              const options = ['UNSELECTED', ...allPlayerNames.filter((n) => !usedNames.includes(n))];

              return (
                <View key={`seed-${seedNum}`} style={styles.seedRow}>
                  <Text style={styles.seedLabel}>{t('seedSlot', { num: seedNum })}</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {options.map((pName) => {
                      const selected = currentSeedVal === pName;
                      return (
                        <TouchableOpacity
                          key={`${seedNum}-${pName}`}
                          disabled={isLocked}
                          onPress={() =>
                            updateSingleTourneySession(
                              activeSession.id,
                              { seeds: { ...(activeSession.seeds || {}), [String(seedNum)]: pName } },
                              false
                            )
                          }
                          style={[styles.smallTag, selected && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                        >
                          <Text style={{ color: selected ? '#fff' : '#333', fontSize: 12, fontWeight: 'bold' }}>
                            {pName === 'UNSELECTED' ? t('unselected') : pName}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              );
            })}
          </View>
        )}

        {hasBracket ? (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 24 }}>
            <TouchableOpacity
              style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
              onPress={() => setViewMode('bracket')}
            >
              <Text style={styles.genBtnText}>{t('goToActiveGame')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.genBtn, { backgroundColor: '#EA4335', paddingHorizontal: 20 }]}
              onPress={handleResetBracket}
            >
              <Text style={styles.genBtnText}>{t('reset')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity style={[styles.genBtn, { marginTop: 24 }]} onPress={handleGenerateBracket}>
            <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* 새 부서 추가 모달 */}
      {showAddDivModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setShowAddDivModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={newDivName}
                onChangeText={setNewDivName}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setShowAddDivModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={handleAddDivision}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

// Part 8. 토너먼트(본선 대진) 화면 (TournamentScreen) 끝까지





// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판 (LeagueScreen)
// 주요 내용: 경기별 점수 입력 카드(LeagueMatchCard), 생성 완료 대진표 잠금 보호(초기화 전까지 명단·대진 수정 차단, 선수 DB 오타 수정만 자동 반영), 대진표 완료 후에도 순위 산정 기준(승점제/승패제) 실시간 선택 기능, 동률 순위 수동 결정, 전체 조 상위권 요약, 현황판·순위표·심판 기록지 이미지 저장 및 인쇄.

const LeagueMatchCard = React.memo(({ matchInfo, idx, updateScore, isColorMode, canScore }) => {
  const { t } = useContext(TranslationContext);
  const [localS1, setLocalS1] = useState(matchInfo.s1);
  const [localS2, setLocalS2] = useState(matchInfo.s2);

  useEffect(() => {
    setLocalS1(matchInfo.s1);
    setLocalS2(matchInfo.s2);
  }, [matchInfo.s1, matchInfo.s2]);

  const handleBlur1 = () => {
    if (!canScore) return;
    let val1 = localS1;
    let val2 = localS2;
    if (val1 === '' && val2 !== '') {
      val1 = '0';
      setLocalS1('0');
    }
    updateScore(matchInfo.id, val1, val2);
  };

  const handleBlur2 = () => {
    if (!canScore) return;
    let val1 = localS1;
    let val2 = localS2;
    if (val2 === '' && val1 !== '') {
      val2 = '0';
      setLocalS2('0');
    }
    updateScore(matchInfo.id, val1, val2);
  };

  const adjustScore = (player, delta) => {
    if (!canScore) return;
    if (player === 1) {
      const current = parseInt(localS1 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS1(next);
      updateScore(matchInfo.id, next, localS2);
    } else {
      const current = parseInt(localS2 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS2(next);
      updateScore(matchInfo.id, localS1, next);
    }
  };

  return (
    <View style={styles.leagueMatchCard}>
      <Text style={styles.matchInfo}>{t('matchNumber', { num: idx + 1, ref: matchInfo.referee || matchInfo.ref || '-' })}</Text>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, alignItems: 'flex-end', paddingRight: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p1, isColorMode), textAlign: 'right' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p1}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 0 }}>
          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(1, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS1}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS1(cleaned);
                updateScore(matchInfo.id, cleaned, localS2);
              }}
              onBlur={handleBlur1}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(1, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={{ marginHorizontal: 6, color: '#888', fontWeight: 'bold' }}>:</Text>

          <View style={styles.scoreControl}>
            {canScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(2, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !canScore && { borderBottomWidth: 0, backgroundColor: '#f5f5f5', borderRadius: 6, paddingVertical: 4 }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={canScore}
              value={localS2}
              onChangeText={(v) => {
                if (!canScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS2(cleaned);
                updateScore(matchInfo.id, localS1, cleaned);
              }}
              onBlur={handleBlur2}
            />
            {canScore && (
              <TouchableOpacity
                style={[styles.scoreBtn, { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                onPress={() => adjustScore(2, 1)}
              >
                <Text style={[styles.scoreBtnText, { color: '#1A73E8' }]}>+</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        <View style={{ flex: 1, alignItems: 'flex-start', paddingLeft: 8 }}>
          <Text
            style={[
              styles.leagueMatchPlayer,
              { color: getColorForPlayer(matchInfo.p2, isColorMode), textAlign: 'left' }
            ]}
            numberOfLines={2}
          >
            {matchInfo.p2}
          </Text>
        </View>
      </View>
    </View>
  );
});

function LeagueScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { isAdmin, isScorer, canScore } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions: sessions,
    updateLeagueSessions: setSessions,
    updateLeagueMatchScore,
    rankingSystem,
    updateRankingSystem: setRankingSystem,
    savedTemplates,
    updateSavedTemplates: setSavedTemplates
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [viewMode, setViewMode] = useState('auto'); // 'auto' | 'setup' | 'board'
  const [clubFilter, setClubFilter] = useState(null);

  const [scoreSort, setScoreSort] = useState('default');
  const [isColorMode, setIsColorMode] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);

  const [isSummaryModal, setIsSummaryModal] = useState(false);
  const [isLeagueSaveModal, setIsLeagueSaveModal] = useState(false);
  const [isTieBreakerModal, setIsTieBreakerModal] = useState(false);

  const gridCaptureRef = useRef();
  const standingsCaptureRef = useRef();
  const printableScorecardsRef = useRef();
  const summaryCaptureRef = useRef();
  const individualScorecardRefs = useRef({});

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const leaguePlayers = activeSession?.players || [];
  const matches = activeSession?.matches || [];
  const tieBreakers = activeSession?.tieBreakers || {};
  const isBracketLocked = matches.length > 0;

  const effectiveView = useMemo(() => {
    if (!isAdmin) return 'board';
    if (viewMode === 'setup') return 'setup';
    if (viewMode === 'board') return 'board';
    return matches.length > 0 ? 'board' : 'setup';
  }, [isAdmin, viewMode, matches.length]);

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const availablePlayers = useMemo(() => {
    const allAssignedNormals = sessions.flatMap((s) => s.players || []).map(normalizeName);
    const filteredObjs = globalPlayers
      .filter((p) => !allAssignedNormals.includes(normalizeName(p.name)))
      .filter((p) => !clubFilter || p.club === clubFilter);
    return sortPlayers(filteredObjs).map((p) => p.name);
  }, [globalPlayers, sessions, clubFilter]);

  const addPlayer = (name) => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id !== activeSession.id) return s;
      if (s.players.includes(name)) return s;
      const newPlayers = [...s.players, name];
      const sorted = sortPlayers(
        newPlayers.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
      ).map((p) => p.name);
      return { ...s, players: sorted };
    });
    setSessions(updated);
  };

  const removePlayer = (name) => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, players: s.players.filter((p) => p !== name), matches: [] };
      }
      return s;
    });
    setSessions(updated);
  };

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || `${sessions.length + 1}조`;
    const newS = { id: Date.now().toString(), name: sName, players: [], matches: [], tieBreakers: {} };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setViewMode('setup');
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (sessions.length <= 1) {
      showNotice(t('error'), '최소 1개의 조는 있어야 합니다.');
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`'${activeSession.name}'를 삭제하시겠습니까?`)) {
        const updated = sessions.filter((s) => s.id !== activeSession.id);
        setSessions(updated);
        setActiveSessionId(updated[0].id);
      }
    } else {
      Alert.alert(t('delGroup'), `'${activeSession.name}'를 삭제하시겠습니까?`, [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('delete'),
          style: 'destructive',
          onPress: () => {
            const updated = sessions.filter((s) => s.id !== activeSession.id);
            setSessions(updated);
            setActiveSessionId(updated[0].id);
          }
        }
      ]);
    }
  };

  const createMatches = () => {
    if (!isAdmin || isBracketLocked) return;
    let n = leaguePlayers.length;
    let playersList = [...leaguePlayers];
    if (n % 2 !== 0) {
      playersList.push('DUMMY');
      n += 1;
    }
    let rounds = [];
    let fixed = playersList[0];
    let rotating = playersList.slice(1);
    for (let r = 0; r < n - 1; r++) {
      let roundMatches = [];
      if (fixed !== 'DUMMY' && rotating[rotating.length - 1] !== 'DUMMY') {
        roundMatches.push({ p1: fixed, p2: rotating[rotating.length - 1] });
      }
      for (let i = 0; i < (n - 2) / 2; i++) {
        let p1 = rotating[i];
        let p2 = rotating[rotating.length - 2 - i];
        if (p1 !== 'DUMMY' && p2 !== 'DUMMY') roundMatches.push({ p1, p2 });
      }
      rounds.push(roundMatches);
      rotating.unshift(rotating.pop());
    }
    let tempMatches = rounds.flat();
    let finalMatches = [];
    let lastMatchPlayers = [];
    while (tempMatches.length > 0) {
      let foundIndex = tempMatches.findIndex(
        (m) => !lastMatchPlayers.includes(m.p1) && !lastMatchPlayers.includes(m.p2)
      );
      let match = foundIndex !== -1 ? tempMatches.splice(foundIndex, 1)[0] : tempMatches.splice(0, 1)[0];
      finalMatches.push(match);
      lastMatchPlayers = [match.p1, match.p2];
    }
    let refCounts = {};
    leaguePlayers.forEach((p) => (refCounts[p] = 0));
    const baseTime = Date.now();
    let scheduleWithRefs = finalMatches.map((match, idx) => {
      let possibleRefs = leaguePlayers.filter((p) => p !== match.p1 && p !== match.p2);
      possibleRefs = shuffleArray(possibleRefs);
      possibleRefs.sort((a, b) => refCounts[a] - refCounts[b]);
      const bestRef = possibleRefs[0];
      refCounts[bestRef] += 1;
      return { id: `LM-${baseTime}-${idx}`, orgIdx: idx, ...match, referee: bestRef, s1: '', s2: '', completed: false };
    });

    const updated = sessions.map((s) =>
      s.id === activeSession.id ? { ...s, matches: scheduleWithRefs, tieBreakers: {}, isLocked: true } : s
    );
    setSessions(updated);
    setViewMode('board');
  };

  const generateSchedule = () => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    if (leaguePlayers.length < 3) {
      showNotice(t('notice'), t('minPlayersReq'));
      return;
    }
    if (leaguePlayers.length > 20) {
      showNotice(t('error'), t('leagueMaxError'));
      return;
    }
    createMatches();
  };

  // 조 초기화 (초기화 시에만 기존 대진표·잠금 해제)
  const resetMatches = () => {
    if (!isAdmin) return;
    const doReset = () => {
      setSessions(
        sessions.map((s) =>
          s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {}, isLocked: false } : s
        )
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
        { text: t('apply'), style: 'destructive', onPress: doReset }
      ]);
    }
  };

  const matchMap = useMemo(() => {
    const map = {};
    matches.forEach((m) => {
      map[getMatchKey(m.p1, m.p2)] = m;
    });
    return map;
  }, [matches]);

  const standings = useMemo(
    () => calculateStandingsData(leaguePlayers, matches, rankingSystem, matchMap, tieBreakers),
    [leaguePlayers, matches, rankingSystem, matchMap, tieBreakers]
  );

  const hasTies = useMemo(
    () => standings.some((s, i, arr) => i > 0 && s.rank === arr[i - 1].rank),
    [standings]
  );

  // 경기 점수 원자적 업데이트
  const handleScoreChange = useCallback(
    (mId, s1, s2) => {
      if (!canScore || !activeSession) return;
      if (typeof updateLeagueMatchScore === 'function') {
        updateLeagueMatchScore(activeSession.id, mId, s1, s2);
      }
    },
    [canScore, activeSession, updateLeagueMatchScore]
  );

  const updateTieBreaker = (playerName, priorityValue) => {
    if (!isAdmin) return;
    const updated = sessions.map((s) => {
      if (s.id === activeSession.id) {
        return { ...s, tieBreakers: { ...s.tieBreakers, [playerName]: parseInt(priorityValue, 10) || 0 } };
      }
      return s;
    });
    setSessions(updated);
  };

  const displayedMatches = useMemo(() => {
    let list = [...matches];
    if (scoreSort === 'name') {
      list.sort((a, b) => a.p1.localeCompare(b.p1));
    } else if (scoreSort === 'class') {
      list.sort((a, b) => extractNumber(a.p1) - extractNumber(b.p1));
    } else {
      list.sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0));
    }
    return list;
  }, [matches, scoreSort]);

  const playerIndexMap = useMemo(() => {
    const map = {};
    leaguePlayers.forEach((p, idx) => (map[p] = idx + 1));
    return map;
  }, [leaguePlayers]);

  const matchSequenceText = useMemo(() => {
    return [...matches]
      .sort((a, b) => (a.orgIdx ?? 0) - (b.orgIdx ?? 0))
      .map((m) => `${playerIndexMap[m.p1]}-${playerIndexMap[m.p2]}`)
      .join(', ');
  }, [matches, playerIndexMap]);

  const captureAndSaveImage = async (targetRef) => {
    try {
      if (!targetRef?.current) return;
      Keyboard.dismiss();
      const localUri = await captureRef(targetRef, { format: 'png', quality: 0.85 });

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `리그전_${activeSession?.name || '결과'}_${Date.now()}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
        await MediaLibrary.saveToLibraryAsync(localUri);
        Alert.alert(t('saveSuccess'), t('saveImageSuccess'));
      }
    } catch (error) {
      showNotice(t('error'), t('saveFailed'));
    }
  };

  const captureAndSaveIndividualImages = async () => {
    try {
      Keyboard.dismiss();
      setIsLeagueSaveModal(false);

      if (Platform.OS !== 'web') {
        const { status } = await MediaLibrary.requestPermissionsAsync(true);
        if (status !== 'granted') {
          Alert.alert(t('needPermission'), t('permissionDesc'));
          return;
        }
      }

      let successCount = 0;
      for (let i = 0; i < displayedMatches.length; i++) {
        const m = displayedMatches[i];
        const targetRef = individualScorecardRefs.current[m.id];
        if (!targetRef) continue;
        const localUri = await captureRef(targetRef, { format: 'png', quality: 0.85 });

        if (Platform.OS === 'web') {
          const link = document.createElement('a');
          link.href = localUri;
          link.download = `기록지_${activeSession?.name}_${i + 1}경기_${m.p1}_vs_${m.p2}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          await new Promise((res) => setTimeout(res, 250));
        } else {
          await MediaLibrary.saveToLibraryAsync(localUri);
        }
        successCount++;
      }

      showNotice(t('saveSuccess'), t('individualSaveDone', { count: successCount }));
    } catch (error) {
      showNotice(t('error'), t('saveFailed'));
    }
  };

  const handleSaveProgress = () => {
    Keyboard.dismiss();
    setSessions([...sessions]);
    showNotice(t('notice'), t('saveProgressMsg'));
  };

  const shareStandings = () => {
    if (leaguePlayers.length === 0) return;
    const mappedText = standings
      .map((s) => t('leagueRankLine', { rank: s.rank, name: s.name, win: s.win, lose: s.lose, pts: s.scoreSum }))
      .join('\n');
    const msg = t('leagueResultText', { groupName: activeSession?.name || '', text: mappedText });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard?.writeText(msg);
      showNotice('알림', '결과가 클립보드에 복사되었습니다.');
    } else {
      Share.share({ message: msg });
    }
  };

  const saveTemplate = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length === 0) {
      showNotice(t('notice'), t('saveListEmpty'));
      return;
    }
    if (savedTemplates.length >= 10) {
      showNotice(t('warning'), t('saveListMax'));
      return;
    }
    const newTemplate = { id: Date.now().toString(), players: [...leaguePlayers] };
    setSavedTemplates([...savedTemplates, newTemplate]);
    showNotice(t('saveSuccess'), t('saveListSuccess'));
  };

  const loadTemplate = (players) => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      showNotice(t('bracketLockedAlertTitle'), t('bracketLockedAlertDesc'));
      return;
    }
    const sorted = sortPlayers(
      players.map((n) => globalPlayers.find((p) => p.name === n) || { name: n, club: DEFAULT_CLUB_KEY })
    ).map((p) => p.name);

    setSessions(
      sessions.map((s) => {
        if (s.id === activeSession.id) return { ...s, players: sorted, matches: [] };
        return s;
      })
    );
    showNotice(t('notice'), t('loadGroupSuccess'));
  };

  const deleteTemplate = (id) => {
    if (!isAdmin) return;
    setSavedTemplates(savedTemplates.filter((tpl) => tpl.id !== id));
  };

  const renderGridBoard = useMemo(() => {
    const statsMap = {};
    standings.forEach((s) => {
      statsMap[s.name] = s;
    });
    const gridWidth = 90 + leaguePlayers.length * 65 + 50 + 70;

    return (
      <View style={styles.gridContainer}>
        <ScrollView horizontal style={{ width: '100%' }} showsHorizontalScrollIndicator={false}>
          <View
            ref={gridCaptureRef}
            collapsable={false}
            style={{ backgroundColor: '#fcfcfc', paddingHorizontal: 5, paddingVertical: 15, alignSelf: 'flex-start' }}
          >
            <Text style={[styles.captureTitle, { marginBottom: 20, textAlign: 'left', width: gridWidth, paddingLeft: 5 }]}>
              {t('leagueBoardTitle', { groupName: activeSession?.name || '' })}
            </Text>

            <View>
              <View style={styles.row}>
                <View style={[styles.cell, styles.headerCell, { width: 90 }]}>
                  <Text style={styles.headerText}>{t('player')}</Text>
                </View>
                {leaguePlayers.map((p, i) => (
                  <View key={`h-${p}`} style={[styles.cell, styles.headerCell]}>
                    <Text style={[styles.headerText, { color: getColorForPlayer(p, isColorMode) }]}>
                      {i + 1}. {p}
                    </Text>
                  </View>
                ))}
                <View style={[styles.cell, styles.headerCell, { width: 50, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#1A73E8' }]}>{t('totalPoints')}</Text>
                </View>
                <View style={[styles.cell, styles.headerCell, { width: 70, backgroundColor: '#eef2f6' }]}>
                  <Text style={[styles.headerText, { color: '#555' }]}>비고</Text>
                </View>
              </View>

              {leaguePlayers.map((rowPlayer, r) => {
                const playerStats = statsMap[rowPlayer];
                const totalScore = playerStats ? playerStats.scoreSum : 0;
                return (
                  <View key={`r-${r}`} style={styles.row}>
                    <View style={[styles.cell, styles.labelCell, { width: 90 }]}>
                      <Text style={[styles.labelText, { color: getColorForPlayer(rowPlayer, isColorMode) }]}>
                        {r + 1}. {rowPlayer}
                      </Text>
                    </View>
                    {leaguePlayers.map((colPlayer, c) => {
                      const match = matchMap[getMatchKey(rowPlayer, colPlayer)];
                      const isSelf = rowPlayer === colPlayer;
                      let displayScore = '';
                      if (!isSelf && match?.completed) {
                        displayScore = match.p1 === rowPlayer ? match.s1 || '0' : match.s2 || '0';
                      }
                      return (
                        <View key={`c-${c}`} style={[styles.cell, isSelf && { backgroundColor: '#eee' }]}>
                          {!isSelf && match?.completed && <Text style={styles.gridScore}>{displayScore}</Text>}
                        </View>
                      );
                    })}
                    <View style={[styles.cell, { width: 50, backgroundColor: '#f8f9fa' }]}>
                      <Text style={[styles.gridScore, { color: '#333' }]}>{totalScore}</Text>
                    </View>
                    <View style={[styles.cell, { width: 70, backgroundColor: '#fff' }]} />
                  </View>
                );
              })}
            </View>

            <View style={{ width: gridWidth, marginTop: 15, paddingHorizontal: 5 }}>
              <Text style={{ fontSize: 11, color: '#666', lineHeight: 18 }}>
                <Text style={{ fontWeight: 'bold' }}>{t('matchOrder')}</Text> {matchSequenceText}
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }, [leaguePlayers, matchMap, standings, t, isColorMode, matchSequenceText, activeSession?.name]);

  // ==========================================
  // 1) 실시간 리그전 현황판 (관전자·진행자·대진표 생성 완료된 운영자)
  // ==========================================
  if (effectiveView === 'board') {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          {isAdmin ? (
            <TouchableOpacity onPress={() => setViewMode('setup')}>
              <Text style={styles.backBtn}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {t('prelimBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          {canScore ? (
            <TouchableOpacity onPress={handleSaveProgress}>
              <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('saveProgress')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>

        {/* 상단 조 탭 */}
        <View style={styles.sessionTabContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
          >
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
                onPress={() => {
                  setActiveSessionId(s.id);
                  setViewMode('auto');
                }}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {matches.length === 0 ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingLeagueStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingBottom: 200, flexGrow: 1 }}
            keyboardShouldPersistTaps="always"
          >
            {/* 대진표 완료 후에도 운영자가 승점제/승패제를 선택할 수 있는 실시간 바 */}
            {isAdmin && (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#f4f7fb',
                  paddingVertical: 8,
                  paddingHorizontal: 15,
                  borderBottomWidth: 1,
                  borderColor: '#dce6f7'
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: '#1A73E8' }}>
                  ⚖️ {t('rankingMethodTitle')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setRankingSystem('points')}
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 14,
                      backgroundColor: rankingSystem === 'points' ? '#1A73E8' : '#fff',
                      borderWidth: 1,
                      borderColor: '#1A73E8'
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: 'bold', color: rankingSystem === 'points' ? '#fff' : '#1A73E8' }}>
                      {t('rankPoints')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setRankingSystem('wins')}
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 14,
                      backgroundColor: rankingSystem === 'wins' ? '#1A73E8' : '#fff',
                      borderWidth: 1,
                      borderColor: '#1A73E8'
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: 'bold', color: rankingSystem === 'wins' ? '#fff' : '#1A73E8' }}>
                      {t('rankWins')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            <View style={{ paddingTop: 15 }}>
              {renderGridBoard}
              <View
                ref={standingsCaptureRef}
                collapsable={false}
                style={[styles.rankSection, { backgroundColor: '#fcfcfc' }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.sectionTitle}>{t('detailedStandings')}</Text>
                  {isAdmin && hasTies && (
                    <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTieBreakerModal(true)}>
                      <Text style={styles.summaryBtnText}>{t('tieBreakerBtn')}</Text>
                    </TouchableOpacity>
                  )}
                </View>

                <View style={[styles.rankRow, { borderBottomWidth: 1, borderColor: '#aaa', paddingBottom: 5 }]}>
                  <Text style={{ width: 45, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('rank')}</Text>
                  <Text style={{ flex: 1, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('name')}</Text>
                  <Text style={{ width: 65, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'center' }}>
                    {t('winLoss')}
                  </Text>
                  <Text style={{ width: 55, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'right' }}>
                    {t('totalPoints')}
                  </Text>
                </View>
                {standings.map((s, i) => {
                  const isTied =
                    (i > 0 && standings[i - 1].rank === s.rank) ||
                    (i < standings.length - 1 && standings[i + 1].rank === s.rank);
                  return (
                    <View key={`rank-${s.name}`} style={[styles.rankRow, isTied && { backgroundColor: '#FFF9C4' }]}>
                      <Text style={{ width: 45 }}>
                        {s.rank}
                        {isTied && <Text style={{ color: '#EA4335', fontSize: 10 }}>({s.internalRank})</Text>}
                      </Text>
                      <Text style={{ flex: 1, fontWeight: 'bold', color: getColorForPlayer(s.name, isColorMode) }}>
                        {s.name}
                      </Text>
                      <Text style={{ width: 65, textAlign: 'center' }}>
                        {t('winLossFormat', { win: s.win, lose: s.lose })}
                      </Text>
                      <Text style={{ width: 55, textAlign: 'right', color: '#1A73E8', fontWeight: 'bold' }}>
                        {s.scoreSum}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={{ paddingHorizontal: 15, marginTop: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 6 }}>
                <Text style={styles.sectionTitle}>{canScore ? t('scoreBoard') : t('spectatorScoreBoard')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity
                    onPress={() => setIsColorMode(!isColorMode)}
                    style={[styles.sortBtn, isColorMode && { backgroundColor: '#eef2f6', borderColor: '#1A73E8' }]}
                  >
                    <Text style={[styles.sortBtnText, isColorMode && { color: '#1A73E8' }]}>{t('colorMode')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('default')}
                    style={[styles.sortBtn, scoreSort === 'default' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'default' && { color: '#fff' }]}>{t('sortDefault')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('name')}
                    style={[styles.sortBtn, scoreSort === 'name' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'name' && { color: '#fff' }]}>{t('sortName')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('class')}
                    style={[styles.sortBtn, scoreSort === 'class' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'class' && { color: '#fff' }]}>{t('sortClass')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <View style={{ backgroundColor: '#fcfcfc', paddingVertical: 10 }}>
              {displayedMatches.map((m, i) => (
                <LeagueMatchCard
                  key={m.id}
                  matchInfo={m}
                  idx={m.orgIdx ?? i}
                  updateScore={handleScoreChange}
                  isColorMode={isColorMode}
                  canScore={canScore}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', paddingHorizontal: 15, marginTop: 20, marginBottom: 15 }}>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareStandings}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginHorizontal: 8 }]}
                onPress={() => setIsLeagueSaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]}
                onPress={() => (Platform.OS === 'web' ? window.print() : showNotice('알림', 'PC 환경에서 인쇄할 수 있습니다.'))}
              >
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        )}

        {/* 동률 순위 결정 모달 */}
        {isAdmin && isTieBreakerModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsTieBreakerModal(false)}>
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '70%', padding: 22 }]}>
                <Text style={styles.sectionTitle}>{t('tieBreakerTitle')}</Text>
                <Text style={{ fontSize: 12, color: '#666', marginBottom: 14 }}>{t('tieBreakerDesc')}</Text>
                <ScrollView style={{ flex: 1 }}>
                  {[
                    ...new Set(
                      standings
                        .filter(
                          (s, i, arr) =>
                            (i > 0 && s.rank === arr[i - 1].rank) ||
                            (i < arr.length - 1 && s.rank === arr[i + 1].rank)
                        )
                        .map((s) => s.rank)
                    )
                  ].map((r) => (
                    <View key={`tie-r-${r}`} style={{ marginBottom: 16, backgroundColor: '#f9f9f9', padding: 10, borderRadius: 8 }}>
                      <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>공동 {r}위 그룹</Text>
                      {standings
                        .filter((s) => s.rank === r)
                        .map((p) => (
                          <View key={`tie-p-${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                            <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{p.name}</Text>
                            <Text style={{ fontSize: 12, marginRight: 8 }}>우선순위:</Text>
                            <TextInput
                              style={{ borderWidth: 1, borderColor: '#ccc', borderRadius: 5, width: 42, textAlign: 'center', padding: 5, backgroundColor: '#fff' }}
                              keyboardType="numeric"
                              value={String(tieBreakers[p.name] || '')}
                              placeholder="0"
                              onChangeText={(v) => updateTieBreaker(p.name, v)}
                            />
                          </View>
                        ))}
                    </View>
                  ))}
                </ScrollView>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, marginTop: 12 }]}
                  onPress={() => setIsTieBreakerModal(false)}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>확인 및 적용</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 이미지 저장 모달 */}
        {isLeagueSaveModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsLeagueSaveModal(false)}>
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    captureAndSaveImage(gridCaptureRef);
                    setIsLeagueSaveModal(false);
                  }}
                >
                  <Text style={styles.exportListText}>📊 {t('saveGrid')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    captureAndSaveImage(standingsCaptureRef);
                    setIsLeagueSaveModal(false);
                  }}
                >
                  <Text style={styles.exportListText}>🏆 {t('saveStandings')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.exportListItem}
                  onPress={() => {
                    captureAndSaveImage(printableScorecardsRef);
                    setIsLeagueSaveModal(false);
                  }}
                >
                  <Text style={styles.exportListText}>🖨️ {t('savePrintableScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.exportListItem} onPress={captureAndSaveIndividualImages}>
                  <Text style={styles.exportListText}>🖨️ {t('saveIndividualScorecards')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, marginTop: 14 }]}
                  onPress={() => setIsLeagueSaveModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 전체 조 상위권 요약 모달 */}
        {isSummaryModal && (
          <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsSummaryModal(false)}>
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
                <View style={{ backgroundColor: '#1A73E8', padding: 18, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
                  <Text style={{ color: '#fff', fontSize: 17, fontWeight: 'bold', textAlign: 'center' }}>
                    {t('summaryTitle')}
                  </Text>
                </View>
                <ScrollView style={{ flex: 1 }}>
                  <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 18, backgroundColor: '#fff' }}>
                    {sessions.map((s) => {
                      const sMap = {};
                      (s.matches || []).forEach((m) => {
                        sMap[getMatchKey(m.p1, m.p2)] = m;
                      });
                      const st = calculateStandingsData(
                        s.players || [],
                        s.matches || [],
                        rankingSystem,
                        sMap,
                        s.tieBreakers || {}
                      );
                      return (
                        <View key={`sum-${s.id}`} style={{ marginBottom: 18, backgroundColor: '#f9f9f9', borderRadius: 10, padding: 14, borderWidth: 1, borderColor: '#eee' }}>
                          <Text style={{ fontSize: 15, fontWeight: 'bold', color: '#1A73E8', marginBottom: 8 }}>📌 {s.name}</Text>
                          {(s.matches || []).length === 0 ? (
                            <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                          ) : (
                            st.slice(0, 3).map((playerStat, i) => (
                              <View key={`sum-p-${playerStat.name}`} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4 }}>
                                <Text style={{ width: 35, fontWeight: 'bold', color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548' }}>
                                  {playerStat.rank}위
                                </Text>
                                <Text style={{ flex: 1, fontWeight: '600', color: '#333' }}>{playerStat.name}</Text>
                                <Text style={{ fontSize: 12, color: '#666' }}>
                                  {playerStat.win}승 {playerStat.lose}패 ({playerStat.scoreSum}점)
                                </Text>
                              </View>
                            ))
                          )}
                        </View>
                      );
                    })}
                  </View>
                </ScrollView>
                <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: '#eee' }}>
                  <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#f0f0f0', alignItems: 'center' }} onPress={() => setIsSummaryModal(false)}>
                    <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('close')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={{ flex: 1, padding: 14, backgroundColor: '#1A73E8', alignItems: 'center' }} onPress={() => captureAndSaveImage(summaryCaptureRef)}>
                    <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        {/* 숨겨진 심판 기록지 출력용 영역 */}
        <View pointerEvents="none" style={{ position: 'absolute', top: -10000, left: 0, opacity: 0 }}>
          <View ref={printableScorecardsRef} collapsable={false} style={{ width: 800, backgroundColor: '#fff', padding: 20 }}>
            <Text style={{ fontSize: 22, fontWeight: 'bold', textAlign: 'center', marginBottom: 24 }}>
              {t('matchScorecardTitle', { groupName: activeSession?.name || '' })}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {displayedMatches.map((m, i) => (
                <View
                  key={`print-${m.id}`}
                  ref={(el) => (individualScorecardRefs.current[m.id] = el)}
                  collapsable={false}
                  style={{ width: '48%', borderWidth: 2, borderColor: '#000', marginBottom: 18, padding: 14, borderRadius: 10, backgroundColor: '#fff' }}
                >
                  <Text style={{ fontSize: 14, fontWeight: 'bold', textAlign: 'center', marginBottom: 12, color: '#1A73E8' }}>
                    [ {activeSession?.name} ]
                  </Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: '#ccc', paddingBottom: 8, marginBottom: 12 }}>
                    <Text style={{ fontSize: 16, fontWeight: 'bold' }}>제 {i + 1}경기</Text>
                    <Text style={{ fontSize: 14 }}>{t('matchRefAndTable', { ref: m.referee || m.ref || '______' })}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', marginBottom: 16 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p1}</Text>
                    <Text style={{ fontSize: 15, color: '#666', marginHorizontal: 8 }}>VS</Text>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center' }}>{m.p2}</Text>
                  </View>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <View key={`g-${g}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                      <Text style={{ width: 60, fontSize: 14, color: '#555' }}>{t('gameNum', { num: g })}</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 12, fontSize: 16 }}>:</Text>
                      <View style={{ width: 55, height: 32, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    </View>
                  ))}
                  <View style={{ borderTopWidth: 2, borderColor: '#000', paddingTop: 10, marginTop: 8, alignItems: 'center' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // ==========================================
  // 2) 운영자 전용: 리그전 조 편성 및 순위 기준 설정 화면
  // ==========================================
  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('prelimSetup')}</Text>
        <View style={{ width: 50 }} />
      </View>

      <View style={styles.sessionTabContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 15 }}
        >
          {sessions.map((s) => (
            <TouchableOpacity
              key={s.id}
              style={[styles.sessionTab, activeSession?.id === s.id && styles.sessionTabActive]}
              onPress={() => {
                setActiveSessionId(s.id);
                setViewMode('auto');
              }}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
            <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 60 }} keyboardShouldPersistTaps="always">
        <View style={styles.leagueSection}>
          {isBracketLocked && (
            <View style={{ backgroundColor: '#FFF8E1', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: '#FFE082', marginBottom: 14 }}>
              <Text style={{ fontSize: 12, color: '#795548', fontWeight: 'bold', lineHeight: 18 }}>
                {t('bracketLockedBanner')}
              </Text>
            </View>
          )}

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>📌 [{activeSession?.name}] 명단 설정</Text>
            {!isBracketLocked && (
              <TouchableOpacity onPress={deleteActiveSession}>
                <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
              </TouchableOpacity>
            )}
          </View>

          {!isBracketLocked && (
            <>
              <Text style={[styles.sectionTitle, { marginTop: 10 }]}>{t('loadFromDb')}</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 10, maxHeight: 50 }}
                contentContainerStyle={{ alignItems: 'center' }}
              >
                <TouchableOpacity
                  style={[styles.clubTab, !clubFilter && styles.clubTabActive]}
                  onPress={() => setClubFilter(null)}
                >
                  <Text style={[styles.clubTabText, !clubFilter && styles.clubTabTextActive]}>{t('all')}</Text>
                </TouchableOpacity>
                {clubs.map((c) => (
                  <TouchableOpacity
                    key={c}
                    style={[styles.clubTab, clubFilter === c && styles.clubTabActive]}
                    onPress={() => setClubFilter(c)}
                  >
                    <Text style={[styles.clubTabText, clubFilter === c && styles.clubTabTextActive]}>
                      {getDisplayClubName(c, t)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={styles.infoText}>{t('swipeInstruction')}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 15, paddingBottom: 5 }}>
                {availablePlayers.length === 0 ? (
                  <Text style={{ color: '#999', marginVertical: 10 }}>{t('noAvailablePlayers')}</Text>
                ) : (
                  availablePlayers.map((pName) => (
                    <TouchableOpacity key={`avail-${pName}`} style={[styles.inactiveTag, { marginBottom: 0 }]} onPress={() => addPlayer(pName)}>
                      <Text style={{ color: '#555' }}>{pName} +</Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </>
          )}

          <Text style={[styles.sectionTitle, { marginTop: 8 }]}>
            {t('confirmedPlayers', { groupName: activeSession?.name || '', count: leaguePlayers.length })}
          </Text>
          <View style={[styles.tagWrap, { minHeight: 50, padding: 10, backgroundColor: '#f9f9f9', borderRadius: 8 }]}>
            {leaguePlayers.length === 0 ? <Text style={{ color: '#999' }}>{t('noSelectedPlayers')}</Text> : null}
            {leaguePlayers.map((p) => (
              <TouchableOpacity
                key={`selected-${p}`}
                disabled={isBracketLocked}
                style={[styles.tag, isBracketLocked && { opacity: 0.85 }]}
                onPress={() => removePlayer(p)}
              >
                <Text>{isBracketLocked ? p : `${p} ✕`}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {matches.length > 0 ? (
            <View style={{ flexDirection: 'row', marginTop: 20, gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
                onPress={() => setViewMode('board')}
              >
                <Text style={styles.genBtnText}>{t('enterBoardBtn', { groupName: activeSession?.name || '' })}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.genBtn, { backgroundColor: '#EA4335' }]} onPress={resetMatches}>
                <Text style={styles.genBtnText}>{t('resetBoardBtn')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity style={[styles.genBtn, { marginTop: 20 }]} onPress={generateSchedule}>
              <Text style={styles.genBtnText}>{t('genMatchesBtn')}</Text>
            </TouchableOpacity>
          )}

          {/* 대진표 완료 후에도 항상 선택 가능한 순위 산정 기준 (승점제 / 승패제) */}
          <Text style={[styles.sectionTitle, { marginTop: 28 }]}>{t('rankingMethodTitle')}</Text>
          <View style={styles.radioGroup}>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'points' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('points')}
            >
              <Text style={[styles.radioText, rankingSystem === 'points' && styles.radioTextActive]}>
                {t('rankPoints')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.radioBtn, rankingSystem === 'wins' && styles.radioBtnActive]}
              onPress={() => setRankingSystem('wins')}
            >
              <Text style={[styles.radioText, rankingSystem === 'wins' && styles.radioTextActive]}>
                {t('rankWins')}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={{ marginTop: 24, borderTopWidth: 1, borderColor: '#eee', paddingTop: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text style={styles.sectionTitle}>{t('savedGroupsInfo')}</Text>
              <TouchableOpacity style={styles.saveGroupBtn} onPress={saveTemplate}>
                <Text style={styles.saveGroupBtnText}>{t('saveCurrentList')}</Text>
              </TouchableOpacity>
            </View>
            {savedTemplates.length === 0 ? (
              <Text style={{ color: '#999', textAlign: 'center', padding: 10 }}>{t('noSavedGroups')}</Text>
            ) : (
              savedTemplates.map((template, index) => (
                <View key={template.id} style={styles.groupRow}>
                  <Text style={styles.groupName}>{t('template', { index: index + 1 })}</Text>
                  <Text style={styles.groupPlayers} numberOfLines={2}>
                    {template.players.join(', ')}
                  </Text>
                  <View style={styles.groupActionBtnWrap}>
                    {!isBracketLocked && (
                      <TouchableOpacity style={styles.groupLoadBtn} onPress={() => loadTemplate(template.players)}>
                        <Text style={styles.groupActionText}>{t('load')}</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.groupDelBtn} onPress={() => deleteTemplate(template.id)}>
                      <Text style={styles.groupActionText}>{t('delete')}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>
        </View>
      </ScrollView>

      {/* 조 추가 모달 */}
      {isAddSessionModal && (
        <Modal visible={true} transparent animationType="none" onRequestClose={() => setIsAddSessionModal(false)}>
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { padding: 24 }]}>
              <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
              <TextInput
                style={[styles.input, { flex: 0, width: '100%', marginBottom: 20 }]}
                placeholder={t('groupNamePlaceholder')}
                placeholderTextColor="#999"
                value={sessionNameInput}
                onChangeText={setSessionNameInput}
                maxLength={15}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={() => setIsAddSessionModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.actionBtn, { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1 }]}
                  onPress={addNewSession}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판 끝까지





// Part 10. 전체 UI 스타일시트
// 주요 내용: 앱 전반의 레이아웃, 모바일 반응형 상단 헤더(topAuthHeader), 버튼, 입력창, 모달, 대진표 트리, 리그전 그리드 표 스타일 정의.

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#fcfcfc' },
  container: { flex: 1 },
  screenContainer: { flex: 1, width: '100%', maxWidth: '100%', overflow: 'hidden' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 15,
    borderBottomWidth: 1,
    borderColor: '#ddd',
    backgroundColor: '#fff'
  },
  topAuthHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#eee'
  },
  headerActionGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%'
  },
  headerActionBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  adminInfoBadge: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    maxWidth: '100%',
    flexShrink: 1
  },
  dashboardLockSummaryPill: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 16,
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#FFE082',
    marginBottom: 20
  },
  dashboardLockSummaryText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#8D6E63',
    textAlign: 'center'
  },
  backBtn: { fontSize: 14, color: '#1A73E8', fontWeight: 'bold' },
  headerTitle: { fontSize: 17, fontWeight: 'bold', color: '#333' },
  homeContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  smallBadge: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchBtn: {
    position: 'absolute',
    top: 20,
    right: 20,
    backgroundColor: '#f0f0f0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchBtnInline: {
    backgroundColor: '#f0f0f0',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchText: { fontSize: 12, fontWeight: 'bold', color: '#333' },
  mainLogo: { fontSize: 56, marginBottom: 8 },
  mainTitle: { fontSize: 24, fontWeight: 'bold', marginBottom: 30, color: '#333' },
  menuBtn: { width: '100%', backgroundColor: '#34A853', padding: 18, borderRadius: 15, marginBottom: 14, elevation: 3 },
  menuBtnText: { color: '#fff', fontSize: 17, fontWeight: 'bold', textAlign: 'center' },
  manualMenuBtn: {
    width: '100%',
    backgroundColor: '#f8f9fa',
    padding: 15,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#ddd',
    elevation: 1
  },
  manualMenuBtnText: { color: '#555', fontSize: 15, fontWeight: 'bold', textAlign: 'center' },
  manualContent: { padding: 20, paddingBottom: 50 },
  manualSection: { marginBottom: 28 },
  manualSectionTitle: {
    fontSize: 17,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 12,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    paddingBottom: 5
  },
  manualBox: { backgroundColor: '#fff', padding: 15, borderRadius: 10, borderWidth: 1, borderColor: '#eee', elevation: 1 },
  manualText: { fontSize: 14, color: '#444', lineHeight: 22, marginBottom: 8 },
  boldText: { fontWeight: 'bold', color: '#222' },
  cardBox: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    marginBottom: 16
  },
  fieldLabel: { fontSize: 13, fontWeight: 'bold', color: '#333', marginBottom: 6, marginLeft: 2 },
  inputRow: { flexDirection: 'row', marginBottom: 10 },
  inputRowBox: { flexDirection: 'row', marginBottom: 10, backgroundColor: '#f5f5f5', padding: 10, borderRadius: 8 },
  input: {
    flex: 1,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    marginRight: 8,
    padding: 8,
    fontSize: 15,
    color: '#333',
    minHeight: 42
  },
  addBtn: { backgroundColor: '#1A73E8', paddingHorizontal: 15, justifyContent: 'center', alignItems: 'center', borderRadius: 8, minHeight: 42 },
  addBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 13 },
  importBtn: { backgroundColor: '#f0f0f0', padding: 10, borderRadius: 8, marginBottom: 15, alignItems: 'center' },
  importBtnText: { color: '#555', fontSize: 13, fontWeight: 'bold' },
  tagWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  tag: {
    backgroundColor: '#eef2f6',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#d1e3f8'
  },
  inactiveTag: {
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#ccc',
    borderStyle: 'dashed'
  },
  sectionTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 10, color: '#1A73E8' },
  infoText: { fontSize: 13, color: '#666', marginBottom: 10 },
  radioGroup: { flexDirection: 'row', marginBottom: 15 },
  radioBtn: {
    flex: 1,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#ccc',
    alignItems: 'center',
    marginHorizontal: 5,
    borderRadius: 8,
    backgroundColor: '#f9f9f9'
  },
  radioBtnActive: { borderColor: '#1A73E8', backgroundColor: '#eef2f6' },
  radioText: { fontSize: 13, color: '#555', fontWeight: 'bold' },
  radioTextActive: { color: '#1A73E8' },
  seedRow: { marginBottom: 14, paddingBottom: 10, borderBottomWidth: 1, borderColor: '#eee' },
  seedLabel: { fontSize: 14, marginBottom: 8, color: '#333', fontWeight: '600' },
  smallTag: {
    backgroundColor: '#f0f0f0',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  genBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 8, alignItems: 'center', justifyContent: 'center', elevation: 2 },
  genBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  modalBox: { width: '90%', maxWidth: 460, backgroundColor: '#fff', padding: 24, borderRadius: 15, alignItems: 'stretch' },
  winnerBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 10, width: '45%', alignItems: 'center' },
  winnerBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  bracketBoard: { backgroundColor: '#ffffff', minHeight: 650, padding: 15, alignSelf: 'flex-start' },
  roundColumn: { width: 140, marginRight: 35, alignItems: 'center' },
  roundTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 18,
    backgroundColor: '#eef2f6',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 15
  },
  matchesColumn: { flex: 1, justifyContent: 'space-around', width: '100%' },
  matchWrapper: { flexDirection: 'row', alignItems: 'center', marginVertical: 10 },
  treeMatchCard: {
    backgroundColor: '#fff',
    width: 130,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#ccc',
    overflow: 'hidden',
    elevation: 2
  },
  playerSlot: { paddingVertical: 8, paddingHorizontal: 5, alignItems: 'center', backgroundColor: '#fdfdfd' },
  winnerSlot: { backgroundColor: '#34A853' },
  treeDivider: { height: 1, backgroundColor: '#eee', width: '100%' },
  treePlayerText: { fontSize: 13, color: '#333' },
  connectorLine: { height: 2, width: 35, backgroundColor: '#ccc', position: 'absolute', right: -35 },
  leagueSection: { padding: 15, backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eee' },
  captureTitle: { fontSize: 18, fontWeight: 'bold', textAlign: 'center', marginBottom: 20, color: '#333' },
  gridContainer: { paddingHorizontal: 15, width: '100%' },
  row: { flexDirection: 'row' },
  cell: {
    width: 65,
    height: 40,
    borderWidth: 0.5,
    borderColor: '#ddd',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0
  },
  headerCell: { backgroundColor: '#f8f9fa' },
  headerText: { fontSize: 10, fontWeight: 'bold', textAlign: 'center' },
  labelCell: { backgroundColor: '#f8f9fa', paddingHorizontal: 2 },
  labelText: { fontSize: 11, fontWeight: 'bold', textAlign: 'center' },
  gridScore: { fontSize: 13, fontWeight: 'bold', color: '#1A73E8' },
  rankSection: { padding: 15, marginTop: 10 },
  rankRow: { flexDirection: 'row', paddingVertical: 10, borderBottomWidth: 0.5, borderColor: '#eee', alignItems: 'center' },
  leagueMatchCard: {
    backgroundColor: '#fff',
    marginHorizontal: 15,
    marginBottom: 8,
    padding: 15,
    borderRadius: 10,
    elevation: 1,
    borderWidth: 1,
    borderColor: '#eee'
  },
  matchInfo: { fontSize: 12, color: '#1A73E8', marginBottom: 10 },
  leagueMatchPlayer: { flex: 1, textAlign: 'center', fontWeight: '600', fontSize: 15 },
  scoreControl: { flexDirection: 'row', alignItems: 'center' },
  scoreBtn: {
    width: 28,
    height: 28,
    backgroundColor: '#f0f0f0',
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  scoreBtnText: { fontSize: 16, fontWeight: 'bold', color: '#555' },
  scoreInput: {
    width: 34,
    textAlign: 'center',
    fontSize: 18,
    color: '#333',
    fontWeight: 'bold',
    padding: 0,
    marginHorizontal: 3,
    borderBottomWidth: 1,
    borderColor: '#1A73E8'
  },
  actionBtn: { justifyContent: 'center', alignItems: 'center' },
  clubTabChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd'
  },
  clubTabChipActive: { backgroundColor: '#1A73E8', borderColor: '#1A73E8' },
  clubTab: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginRight: 8,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd',
    alignSelf: 'center'
  },
  clubTabActive: { backgroundColor: '#1A73E8', borderColor: '#1A73E8' },
  clubTabText: { fontSize: 13, fontWeight: 'bold', color: '#555' },
  clubTabTextActive: { color: '#fff' },
  addingToClubHint: {
    fontSize: 13,
    color: '#34A853',
    fontWeight: 'bold',
    marginBottom: 12,
    backgroundColor: '#EAF3DE',
    padding: 10,
    borderRadius: 8,
    textAlign: 'center'
  },
  playerDbCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e6e6e6'
  },
  exportOptionBtn: {
    paddingVertical: 14,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderColor: '#eee'
  },
  exportListItem: { paddingVertical: 15, borderBottomWidth: 1, borderColor: '#eee' },
  exportListText: { fontSize: 16, color: '#333', fontWeight: '500' },
  sortBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 15, borderWidth: 1, borderColor: '#ddd', marginLeft: 5 },
  sortBtnText: { fontSize: 11, color: '#555', fontWeight: 'bold' },
  sessionTabContainer: { backgroundColor: '#fff', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#ddd' },
  sessionTab: {
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 20,
    backgroundColor: '#f0f0f0',
    marginRight: 10,
    borderWidth: 1,
    borderColor: '#ccc'
  },
  sessionTabActive: { backgroundColor: '#1A73E8', borderColor: '#1A73E8' },
  sessionTabText: { fontSize: 14, fontWeight: 'bold', color: '#555' },
  sessionTabTextActive: { color: '#fff' },
  sessionTabAdd: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#eef2f6',
    borderWidth: 1,
    borderColor: '#1A73E8',
    borderStyle: 'dashed',
    justifyContent: 'center'
  },
  sessionTabAddText: { color: '#1A73E8', fontWeight: 'bold', fontSize: 13 },
  summaryBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#FBE9E7',
    borderWidth: 1,
    borderColor: '#FF7043',
    marginLeft: 12,
    justifyContent: 'center'
  },
  summaryBtnText: { color: '#D84315', fontWeight: 'bold', fontSize: 13 },
  saveGroupBtn: { backgroundColor: '#1A73E8', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 20, elevation: 1 },
  saveGroupBtnText: { color: '#fff', fontSize: 12, fontWeight: 'bold' },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f9f9f9',
    padding: 12,
    borderRadius: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#eee'
  },
  groupName: { width: 70, fontWeight: 'bold', color: '#1A73E8', fontSize: 13 },
  groupPlayers: { flex: 1, fontSize: 12, color: '#555', paddingRight: 10 },
  groupActionBtnWrap: { flexDirection: 'row' },
  groupLoadBtn: { backgroundColor: '#34A853', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 5, marginRight: 5 },
  groupDelBtn: { backgroundColor: '#EA4335', paddingVertical: 6, paddingHorizontal: 10, borderRadius: 5 },
  groupActionText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  actionBtn3: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2
  },
  actionBtn3Text: { color: '#fff', fontWeight: 'bold', fontSize: 13 }
});

// Part 10. 전체 UI 스타일시트 끝까지