// Part 1. 임포트 및 Firebase 초기 설정 - 주요 내용: React Native / Expo 핵심 모듈 임포트, 최고 관리자 이메일(SUPER_ADMIN_EMAIL) 상수, 최고 관리자 로그인 세션을 유지한 채 새 운영자 계정을 생성하기 위한 보조 Firebase 인스턴스(secondaryAuth).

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

function renamePlayerInRounds(roundsArr, oldName, finalName) {
  if (!Array.isArray(roundsArr) || roundsArr.length === 0) return { changed: false, rounds: [] };
  let changed = false;
  const nextRounds = roundsArr.map((r) =>
    (Array.isArray(r) ? r : []).map((m) => {
      if (!m) return m;
      if (m.p1 === oldName || m.p2 === oldName || m.winner === oldName) {
        changed = true;
        return {
          ...m,
          p1: m.p1 === oldName ? finalName : m.p1,
          p2: m.p2 === oldName ? finalName : m.p2,
          winner: m.winner === oldName ? finalName : m.winner
        };
      }
      return m;
    })
  );
  return { changed, rounds: nextRounds };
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
    addGroup: '+ 조 추가',
    loadSavedBtn: '📂 불러오기',
    saveGroupBtn: '💾 명단 저장',
    groupSetupTitle: '{groupName} 편성 ({count}/20명)',
    delGroup: '조 삭제',
    selectFromDb: '선수 DB에서 터치하여 추가:',
    noMorePlayers: '추가할 수 있는 남은 선수가 없습니다.',
    rankingCriteria: '순위 산정 기준 설정',
    byPoints: '승점(득점) 우선제',
    byWins: '다승(승수) 우선제',
    genLeagueBtn: '대진표 생성 및 경기 시작',
    backToSetup: '← 조 편성',
    boardTitle: '{groupName} 현황판',
    summaryBtn: '🏆 전체 조 순위',
    colorOn: '🎨 색상 ON',
    colorOff: '🎨 색상 OFF',
    matchOrder: '진행 순서:',
    matchScoreInput: '경기별 점수 입력 (심판 자동 배정)',
    sortOrder: '순서순',
    sortName: '이름순',
    sortClass: '부수순',
    standingsTitle: '{groupName} 순위표 (실시간)',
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
    winLose: '승/패',
    points: '득점',
    diff: '득실',
    saveResultImage: '📸 결과 이미지 저장 / 출력',
    printBtn: '🖨️ 결과 인쇄하기',
    selectSaveOption: '저장 및 출력 옵션 선택',
    saveBoardImage: '현황판(교차표) 이미지 저장',
    saveStandingsImage: '상세 순위표 이미지 저장',
    saveAllScorecards: '심판 기록지 전체(모아찍기) 저장',
    saveEachScorecard: '개별 경기 심판 기록지 (1장씩 저장)',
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
    manualSec2Title: '🔄 2. 리그전 (조별 예선)',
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
    addGroup: '+ Add Group',
    loadSavedBtn: '📂 Load',
    saveGroupBtn: '💾 Save List',
    groupSetupTitle: '{groupName} Setup ({count}/20)',
    delGroup: 'Delete Group',
    selectFromDb: 'Tap from Player DB to add:',
    noMorePlayers: 'No more players available.',
    rankingCriteria: 'Ranking Criteria',
    byPoints: 'Points First',
    byWins: 'Wins First',
    genLeagueBtn: 'Generate Schedule & Start',
    backToSetup: '← Setup',
    boardTitle: '{groupName} Board',
    summaryBtn: '🏆 Summary',
    colorOn: '🎨 Color ON',
    colorOff: '🎨 Color OFF',
    matchOrder: 'Order:',
    matchScoreInput: 'Match Scores (Auto Referee)',
    sortOrder: 'By Order',
    sortName: 'By Name',
    sortClass: 'By Class',
    standingsTitle: '{groupName} Standings (Live)',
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
    winLose: 'W/L',
    points: 'Pts',
    diff: 'Diff',
    saveResultImage: '📸 Save / Export Image',
    printBtn: '🖨️ Print Results',
    selectSaveOption: 'Select Export Option',
    saveBoardImage: 'Save Matrix Board Image',
    saveStandingsImage: 'Save Standings Image',
    saveAllScorecards: 'Save All Scorecards (Combined)',
    saveEachScorecard: 'Save Individual Scorecards',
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
    manualSec2Title: '🔄 2. League (Group Stage)',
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
// 주요 내용: 웹 브라우저 스크롤·인쇄(@media print) CSS 주입 및 과거 캐시/서비스워커 정리  최초 접속·재접속 시 Firestore 서버 강제 최신 동기화(getDocFromServer, enableNetwork)  Firebase Auth 상태 및 userRoles, global/playerDB, 선택된 tournaments/{id} 실시간 구독(onSnapshot)  운영자 로그인 모달(isLoginModal) 및 신규 운영자 계정 신청 화면(isSignupScreen)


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
    if (Platform.OS === 'web') {
      const style = document.createElement('style');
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

      // 과거 배포된 서비스 워커 및 브라우저 Cache Storage에 남은 정적/이전 자료 정리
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
        // 최초 서버 응답 전에 로컬 캐시가 비어있는 상태로 먼저 반환되는 경우 무시하여 빈 화면 깜빡임 및 오판 방지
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

    // 1) 마운트 즉시 실행 + Firebase Auth 복원 완료 직후 재실행
    runFreshSync();
    if (typeof auth.authStateReady === 'function') {
      auth
        .authStateReady()
        .then(() => {
          if (!cancelled) runFreshSync();
        })
        .catch(() => {});
    }

    // 2) 브라우저 재접속 / BFCache 복원 / 탭 전환 / 네트워크 재연결 감지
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

    // 3) 모바일 앱 포그라운드 복귀 감지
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

          // 서버 확인 완료 후 공용 DB(global/playerDB)가 실제로 없을 때만 기존 대회 선수 명단을 1회 이관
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
        Alert.alert('오류', '공용 선수 DB 저장에 실패했습니다.');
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

      // 로컬 상태 즉시 반영 (해당 sessionId 및 matchId만 갱신)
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

      // Firestore 트랜잭션으로 저장 직전 최신 스냅샷 기준 해당 match.id만 병합 업데이트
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
      Alert.alert(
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
              <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                {showGlobalManual ? (
                  <ManualScreen setScreen={() => setShowGlobalManual(false)} />
                ) : showGlobalPlayerDb && isAdmin ? (
                  <PlayerManagerScreen setScreen={() => setShowGlobalPlayerDb(false)} />
                ) : !activeTourneyId ? (
                  <TournamentSelectScreen
                    openManual={() => setShowGlobalManual(true)}
                    openGlobalPlayerDb={() => setShowGlobalPlayerDb(true)}
                  />
                ) : (
                  <MainAppRouter />
                )}
              </KeyboardAvoidingView>

              {/* 🔐 운영자·진행자 로그인 모달 (로그인 전용) */}
              <Modal visible={isLoginModal} transparent animationType="fade">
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

              {/* 📝 신규 계정 등록(권한 신청) 전용 화면 */}
              <Modal visible={isSignupScreen} transparent={false} animationType="slide">
                <SafeAreaView style={styles.safeArea}>
                  <KeyboardAvoidingView
                    style={styles.screenContainer}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                  >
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
                      keyboardShouldPersistTaps="handled"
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
                  </KeyboardAvoidingView>
                </SafeAreaView>
              </Modal>
            </SafeAreaView>
          </TournamentContext.Provider>
        </AuthContext.Provider>
      </TranslationContext.Provider>
    </SafeAreaProvider>
  );
}


// Part 4. 루트 App 컴포넌트 — 인증·DB 실시간 동기화 및 로그인/가입 모달 끝까지






// Part 5. 로비 화면 — 다중 대회 선택 및 최고 관리자 권한 관리
// 주요 내용: 진행 중인 대회 목록 실시간 조회 및 최초·재접속 시 서버 강제 최신화, 새 대회 개설/삭제(최고 관리자 전용) 공용 선수 DB 바로가기 버튼(운영자/최고관리자 전용) 최고 관리자 전용 운영자·진행자 ID 즉시 발급 및 기존 가입자 권한 지정/해제/삭제 모달(showAdminManage)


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

  // 최고 관리자 전용: 운영자·진행자 ID 권한 관리 모달 상태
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

  // 최고 관리자 권한 관리 모달 열릴 때 전체 사용자/운영자/진행자 목록 실시간 구독
  useEffect(() => {
    if (!isSuperAdmin || !showAdminManage) return;
    const unsub = onSnapshot(collection(db, 'userRoles'), (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => {
        const order = { superadmin: 0, admin: 1, scorer: 2, guest: 3 };
        return (order[a.role] ?? 4) - (order[b.role] ?? 4);
      });
      setUserRolesList(list);
    });
    return () => unsub();
  }, [isSuperAdmin, showAdminManage]);

  const handleCreateTournament = async () => {
    const trimmed = newTourneyName.trim();
    if (!trimmed || !isSuperAdmin || creatingTourney) return;
    setCreatingTourney(true);
    try {
      await addDoc(collection(db, 'tournaments'), {
        name: trimmed,
        createdAt: Date.now(),
        createdBy: user?.email || '',
        leagueSessions: createDefaultLeagueSessions(),
        tourneySessions: serializeTourneySessionsForFirestore(createDefaultTourneySessions(t)),
        rankingSystem: 'points',
        savedTemplates: []
      });
      setNewTourneyName('');
    } catch (e) {
      Alert.alert('오류', e.message || '대회 생성에 실패했습니다.');
    } finally {
      setCreatingTourney(false);
    }
  };

  const handleDeleteTournament = (item) => {
    if (!isSuperAdmin) return;
    const doDelete = async () => {
      try {
        await deleteDoc(doc(db, 'tournaments', item.id));
      } catch (e) {
        Alert.alert('오류', '대회 삭제에 실패했습니다.');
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
      Alert.alert('입력 오류', '운영자/진행자 이메일과 6자 이상의 초기 비밀번호를 입력해주세요.');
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
      Alert.alert('발급 완료', `[${email}] 계정이 생성되고 '${roleLabel}' 권한이 부여되었습니다.`);
    } catch (e) {
      Alert.alert('계정 생성 오류', e.message || '운영자 계정 생성에 실패했습니다.');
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
      Alert.alert('오류', '권한 변경에 실패했습니다.');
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
        Alert.alert('삭제 완료', `[${displayLabel}] 계정의 권한 및 목록이 삭제되었습니다.`);
      } catch (e) {
        Alert.alert('오류', '계정 삭제에 실패했습니다.');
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
        <TouchableOpacity style={styles.langBtn} onPress={toggleLocale}>
          <Text style={styles.langBtnText}>{t('langSwitch')}</Text>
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

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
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

      {/* 최고 관리자 전용: 운영자·진행자 권한 부여 및 ID 발급 모달 */}
      <Modal visible={showAdminManage} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxHeight: '88%', width: '92%', maxWidth: 520 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 18, color: '#D93025', marginBottom: 6 }]}>
              👑 운영자 · 진행자 계정 발급 및 권한 관리
            </Text>
            <Text style={{ fontSize: 12, color: '#666', marginBottom: 14, lineHeight: 18 }}>
              • 운영자: 선수 DB, 조 편성, 대진표 생성/초기화, 점수 입력 등 모든 권한{'\n'}
              • 진행자: 선수 DB·조 편성 제외, 리그 점수 및 토너먼트 승자 입력·수정만 가능
            </Text>

            <ScrollView style={{ maxHeight: 430 }} keyboardShouldPersistTaps="handled">
              {/* 새 운영자·진행자 ID 즉시 발급 */}
              <View
                style={{
                  backgroundColor: '#f8f9fa',
                  padding: 14,
                  borderRadius: 10,
                  marginBottom: 16,
                  borderWidth: 1,
                  borderColor: '#e0e0e0'
                }}
              >
                <Text style={{ fontWeight: 'bold', fontSize: 14, marginBottom: 10, color: '#222' }}>
                  1. 새 운영자 · 진행자 ID 즉시 발급
                </Text>

                {/* 발급 권한 등급 선택 */}
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                  <TouchableOpacity
                    onPress={() => setNewOpRole('admin')}
                    style={{
                      flex: 1,
                      paddingVertical: 9,
                      borderRadius: 8,
                      alignItems: 'center',
                      backgroundColor: newOpRole === 'admin' ? '#188038' : '#fff',
                      borderWidth: 1,
                      borderColor: newOpRole === 'admin' ? '#188038' : '#ccc'
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: newOpRole === 'admin' ? '#fff' : '#444' }}>
                      🛡️ 운영자 권한
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setNewOpRole('scorer')}
                    style={{
                      flex: 1,
                      paddingVertical: 9,
                      borderRadius: 8,
                      alignItems: 'center',
                      backgroundColor: newOpRole === 'scorer' ? '#E37400' : '#fff',
                      borderWidth: 1,
                      borderColor: newOpRole === 'scorer' ? '#E37400' : '#ccc'
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: 'bold', color: newOpRole === 'scorer' ? '#fff' : '#444' }}>
                      ✍️ 진행자 권한
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  style={[styles.input, { flex: 0, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginBottom: 8 }]}
                  placeholder="이메일 (예: staff1@pingpong.com)"
                  placeholderTextColor="#999"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={newOpEmail}
                  onChangeText={setNewOpEmail}
                />
                <TextInput
                  style={[styles.input, { flex: 0, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginBottom: 8 }]}
                  placeholder="초기 비밀번호 (6자 이상)"
                  placeholderTextColor="#999"
                  secureTextEntry
                  value={newOpPw}
                  onChangeText={setNewOpPw}
                />
                <TextInput
                  style={[styles.input, { flex: 0, backgroundColor: '#fff', borderRadius: 6, paddingHorizontal: 10, marginBottom: 10 }]}
                  placeholder="소속/이름 메모 (예: 경기부 진행자)"
                  placeholderTextColor="#999"
                  value={newOpMemo}
                  onChangeText={setNewOpMemo}
                />
                <TouchableOpacity
                  style={[styles.genBtn, { backgroundColor: newOpRole === 'scorer' ? '#E37400' : '#188038', padding: 12 }]}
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

              {/* 기존 가입자 권한 지정 / 해제 / 계정 삭제 */}
              <Text style={{ fontWeight: 'bold', fontSize: 14, marginBottom: 10, color: '#222' }}>
                2. 등록된 사용자 권한 관리 ({userRolesList.length}명)
              </Text>
              {userRolesList.map((u) => {
                const isThisSuper = (u.email || '').toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() || u.role === 'superadmin';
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
                      paddingVertical: 11,
                      paddingHorizontal: 10,
                      borderBottomWidth: 1,
                      borderColor: '#eee'
                    }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#222' }}>
                          {u.name ? `${u.name} (${u.email || u.id})` : u.email || u.id}
                        </Text>
                        <Text style={{ fontSize: 11, color: roleColor, fontWeight: 'bold', marginTop: 2 }}>
                          {roleTitle} {u.memo ? `· ${u.memo}` : ''}
                        </Text>
                      </View>
                      {!isThisSuper && (
                        <TouchableOpacity
                          onPress={() => handleDeleteUserAccount(u)}
                          style={{
                            paddingVertical: 5,
                            paddingHorizontal: 9,
                            borderRadius: 6,
                            backgroundColor: '#fff5f5',
                            borderWidth: 1,
                            borderColor: '#f5c2c7'
                          }}
                        >
                          <Text style={{ color: '#D93025', fontSize: 11, fontWeight: 'bold' }}>계정 삭제</Text>
                        </TouchableOpacity>
                      )}
                    </View>

                    {!isThisSuper && (
                      <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'admin')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isThisAdmin ? '#188038' : '#f1f3f4'
                          }}
                        >
                          <Text style={{ color: isThisAdmin ? '#fff' : '#333', fontSize: 11, fontWeight: 'bold' }}>
                            운영자
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'scorer')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: isThisScorer ? '#E37400' : '#f1f3f4'
                          }}
                        >
                          <Text style={{ color: isThisScorer ? '#fff' : '#333', fontSize: 11, fontWeight: 'bold' }}>
                            진행자
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleSetUserRole(u, 'guest')}
                          style={{
                            flex: 1,
                            paddingVertical: 6,
                            borderRadius: 6,
                            alignItems: 'center',
                            backgroundColor: !isThisAdmin && !isThisScorer ? '#5F6368' : '#f1f3f4'
                          }}
                        >
                          <Text style={{ color: !isThisAdmin && !isThisScorer ? '#fff' : '#333', fontSize: 11, fontWeight: 'bold' }}>
                            일반(해제)
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>

            <TouchableOpacity
              style={{ backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 14 }}
              onPress={() => setShowAdminManage(false)}
            >
              <Text style={{ fontWeight: 'bold', color: '#333' }}>닫기</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
- <Text style={styles.boldText}>{t('manualS1B4Title')}</Text> {t('manualS1B4Desc')}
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






// Part 7. 전체 대회 공용 선수 관리 DB 화면 
// 주요 내용: 클럽(소속)별 필터 탭 및 새 클럽 생성(isAddClubModal) 선수 개별 등록/수정/삭제(addPlayer, openEditModal, handleSaveEditPlayer, renderPlayerItem) 선수 수정 시 roundsMap · brackets 서브컬렉션 일괄 반영(buildRenamedTourneyUpdates, buildRenamedBracketUpdates) 텍스트 붙여넣기 일괄 등록(handleImport) 및 클럽별/전체 명단 공유(handleExportTarget)


// 문자열 또는 선수 슬롯 객체({ name, ... }) 내 선수 이름 치환 헬퍼
function replacePlayerEntity(val, oldName, finalName) {
  if (!val) return { changed: false, value: val };
  if (typeof val === 'string') {
    return val === oldName ? { changed: true, value: finalName } : { changed: false, value: val };
  }
  if (typeof val === 'object' && val.name === oldName) {
    return { changed: true, value: { ...val, name: finalName } };
  }
  return { changed: false, value: val };
}

// 2차원 rounds 배열 내 매치 슬롯 일괄 치환 헬퍼
function patchRoundsArray(rounds, oldName, finalName) {
  if (!Array.isArray(rounds) || rounds.length === 0) {
    return { changed: false, rounds };
  }
  let changed = false;
  const nextRounds = rounds.map((round) => {
    if (!Array.isArray(round)) return round;
    return round.map((m) => {
      if (!m || typeof m !== 'object') return m;
      let mChanged = false;
      const nextM = { ...m };
      ['p1', 'p2', 'winner', 'player1', 'player2', 'slot1', 'slot2'].forEach((field) => {
        if (Object.prototype.hasOwnProperty.call(nextM, field)) {
          const res = replacePlayerEntity(nextM[field], oldName, finalName);
          if (res.changed) {
            nextM[field] = res.value;
            mChanged = true;
          }
        }
      });
      if (mChanged) changed = true;
      return nextM;
    });
  });
  return { changed, rounds: nextRounds };
}

// roundsMap 객체({ roundKey: match[] }) 내 모든 매치 슬롯 일괄 치환 헬퍼
function patchRoundsMap(roundsMap, oldName, finalName) {
  if (!roundsMap || typeof roundsMap !== 'object' || Array.isArray(roundsMap)) {
    return { changed: false, roundsMap };
  }
  let changed = false;
  const nextRoundsMap = {};
  Object.keys(roundsMap).forEach((roundKey) => {
    const matches = roundsMap[roundKey];
    if (!Array.isArray(matches)) {
      nextRoundsMap[roundKey] = matches;
      return;
    }
    nextRoundsMap[roundKey] = matches.map((m) => {
      if (!m || typeof m !== 'object') return m;
      let mChanged = false;
      const nextM = { ...m };
      ['p1', 'p2', 'winner', 'player1', 'player2', 'slot1', 'slot2'].forEach((field) => {
        if (Object.prototype.hasOwnProperty.call(nextM, field)) {
          const res = replacePlayerEntity(nextM[field], oldName, finalName);
          if (res.changed) {
            nextM[field] = res.value;
            mChanged = true;
          }
        }
      });
      if (mChanged) changed = true;
      return nextM;
    });
  });
  return { changed, roundsMap: nextRoundsMap };
}

// 기존 대회 루트 문서(leagueSessions, tourneySessions, roundsMap, savedTemplates) 내 선수 이름 일괄 치환 헬퍼
function buildRenamedTourneyUpdates(data, oldName, finalName) {
  let changed = false;
  const updates = {};

  const rawLeague = Array.isArray(data.leagueSessions)
    ? data.leagueSessions
    : data.leagueSessions
    ? JSON.parse(data.leagueSessions)
    : [];
  if (rawLeague.length > 0) {
    let leagueChanged = false;
    const nextLeague = rawLeague.map((s) => {
      const hasInPlayers = (s.players || []).includes(oldName);
      const hasInMatches = (s.matches || []).some(
        (m) => m.p1 === oldName || m.p2 === oldName || m.referee === oldName
      );
      const hasInTie = s.tieBreakers && Object.prototype.hasOwnProperty.call(s.tieBreakers, oldName);
      if (!hasInPlayers && !hasInMatches && !hasInTie) return s;

      leagueChanged = true;
      const nextPlayers = sortPlayers(
        (s.players || []).map((n) => (n === oldName ? finalName : n))
      );
      const nextMatches = (s.matches || []).map((m) => ({
        ...m,
        p1: m.p1 === oldName ? finalName : m.p1,
        p2: m.p2 === oldName ? finalName : m.p2,
        referee: m.referee === oldName ? finalName : m.referee
      }));
      const nextTieBreakers = { ...(s.tieBreakers || {}) };
      if (hasInTie) {
        nextTieBreakers[finalName] = nextTieBreakers[oldName];
        delete nextTieBreakers[oldName];
      }
      return { ...s, players: nextPlayers, matches: nextMatches, tieBreakers: nextTieBreakers };
    });
    if (leagueChanged) {
      changed = true;
      updates.leagueSessions = nextLeague;
    }
  }

  const rawTourney = Array.isArray(data.tourneySessions)
    ? data.tourneySessions
    : data.tourneySessions
    ? JSON.parse(data.tourneySessions)
    : [];
  if (rawTourney.length > 0) {
    let tourneyChanged = false;
    const nextTourney = rawTourney.map((s) => {
      const hasImported = (s.importedPlayers || []).includes(oldName);
      const hasSeed = s.seeds && Object.values(s.seeds).includes(oldName);
      const hasEntry = (s.entryList || []).includes(oldName);
      const roundsPatch = patchRoundsArray(s.rounds || [], oldName, finalName);
      const roundsMapPatch = patchRoundsMap(s.roundsMap, oldName, finalName);

      if (!hasImported && !hasSeed && !hasEntry && !roundsPatch.changed && !roundsMapPatch.changed) {
        return s;
      }

      tourneyChanged = true;
      const nextImported = s.importedPlayers
        ? s.importedPlayers.map((n) => (n === oldName ? finalName : n))
        : null;
      const nextSeeds = { ...(s.seeds || {}) };
      Object.keys(nextSeeds).forEach((k) => {
        if (nextSeeds[k] === oldName) nextSeeds[k] = finalName;
      });
      const nextEntry = (s.entryList || []).map((n) => (n === oldName ? finalName : n));
      const nextSession = {
        ...s,
        importedPlayers: nextImported,
        seeds: nextSeeds,
        entryList: nextEntry,
        rounds: roundsPatch.rounds
      };
      if (s.roundsMap) {
        nextSession.roundsMap = roundsMapPatch.roundsMap;
      }
      return nextSession;
    });
    if (tourneyChanged) {
      changed = true;
      updates.tourneySessions = nextTourney;
    }
  }

  if (data.roundsMap) {
    const rootMapPatch = patchRoundsMap(data.roundsMap, oldName, finalName);
    if (rootMapPatch.changed) {
      changed = true;
      updates.roundsMap = rootMapPatch.roundsMap;
    }
  }

  if (Array.isArray(data.rounds)) {
    const rootRoundsPatch = patchRoundsArray(data.rounds, oldName, finalName);
    if (rootRoundsPatch.changed) {
      changed = true;
      updates.rounds = rootRoundsPatch.rounds;
    }
  }

  const rawTemplates = Array.isArray(data.savedTemplates)
    ? data.savedTemplates
    : data.savedTemplates
    ? JSON.parse(data.savedTemplates)
    : [];
  if (rawTemplates.length > 0) {
    let tplChanged = false;
    const nextTemplates = rawTemplates.map((tpl) => {
      if (!(tpl.players || []).includes(oldName)) return tpl;
      tplChanged = true;
      return {
        ...tpl,
        players: sortPlayers(tpl.players.map((n) => (n === oldName ? finalName : n)))
      };
    });
    if (tplChanged) {
      changed = true;
      updates.savedTemplates = nextTemplates;
    }
  }

  return { changed, updates };
}

// 대회 하위 brackets 서브컬렉션(tournaments/{tourneyId}/brackets/{division}) 일괄 치환 헬퍼
function buildRenamedBracketUpdates(bData, oldName, finalName) {
  if (!bData || typeof bData !== 'object') {
    return { changed: false, updates: {} };
  }
  let changed = false;
  const updates = {};

  if (Array.isArray(bData.rounds)) {
    const roundsPatch = patchRoundsArray(bData.rounds, oldName, finalName);
    if (roundsPatch.changed) {
      changed = true;
      updates.rounds = roundsPatch.rounds;
    }
  }

  if (bData.roundsMap) {
    const roundsMapPatch = patchRoundsMap(bData.roundsMap, oldName, finalName);
    if (roundsMapPatch.changed) {
      changed = true;
      updates.roundsMap = roundsMapPatch.roundsMap;
    }
  }

  if (Array.isArray(bData.entryList)) {
    let entryChanged = false;
    const nextEntryList = bData.entryList.map((item) => {
      const res = replacePlayerEntity(item, oldName, finalName);
      if (res.changed) entryChanged = true;
      return res.value;
    });
    if (entryChanged) {
      changed = true;
      updates.entryList = nextEntryList;
    }
  }

  if (Array.isArray(bData.importedPlayers)) {
    let impChanged = false;
    const nextImported = bData.importedPlayers.map((item) => {
      const res = replacePlayerEntity(item, oldName, finalName);
      if (res.changed) impChanged = true;
      return res.value;
    });
    if (impChanged) {
      changed = true;
      updates.importedPlayers = nextImported;
    }
  }

  if (Array.isArray(bData.seeds)) {
    let seedsArrChanged = false;
    const nextSeedsArr = bData.seeds.map((item) => {
      const res = replacePlayerEntity(item, oldName, finalName);
      if (res.changed) seedsArrChanged = true;
      return res.value;
    });
    if (seedsArrChanged) {
      changed = true;
      updates.seeds = nextSeedsArr;
    }
  } else if (bData.seeds && typeof bData.seeds === 'object') {
    let seedsObjChanged = false;
    const nextSeedsObj = { ...bData.seeds };
    Object.keys(nextSeedsObj).forEach((k) => {
      const res = replacePlayerEntity(nextSeedsObj[k], oldName, finalName);
      if (res.changed) {
        nextSeedsObj[k] = res.value;
        seedsObjChanged = true;
      }
    });
    if (seedsObjChanged) {
      changed = true;
      updates.seeds = nextSeedsObj;
    }
  }

  if (bData.champion) {
    const champRes = replacePlayerEntity(bData.champion, oldName, finalName);
    if (champRes.changed) {
      changed = true;
      updates.champion = champRes.value;
    }
  }

  if (bData.runnerUp) {
    const runnerRes = replacePlayerEntity(bData.runnerUp, oldName, finalName);
    if (runnerRes.changed) {
      changed = true;
      updates.runnerUp = runnerRes.value;
    }
  }

  return { changed, updates };
}

// ==========================================
// 👥 선수 관리 DB (전체 대회 공용 - 운영자/최고관리자 전용)
// ==========================================
function PlayerManagerScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { globalPlayers, updatePlayers } = useContext(TournamentContext);

  const [name, setName] = useState('');
  const [selectedClub, setSelectedClub] = useState(null);
  const [isAddClubModal, setIsAddClubModal] = useState(false);
  const [newClubName, setNewClubName] = useState('');
  const [importText, setImportText] = useState('');
  const [isImportModal, setIsImportModal] = useState(false);
  const [isExportModal, setIsExportModal] = useState(false);

  // 실시간 선수 검색어 상태
  const [searchQuery, setSearchQuery] = useState('');

  // 선수 정보 수정 모달 상태 (부수 분리 입력 제거 -> 단일 이름 입력 통합)
  const [editingPlayer, setEditingPlayer] = useState(null);
  const [editPlayerName, setEditPlayerName] = useState('');
  const [editClub, setEditClub] = useState('');
  const [isSyncingBrackets, setIsSyncingBrackets] = useState(false);

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const displayedPlayers = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return globalPlayers.filter((player) => {
      // 1. 기존 클럽 탭 필터
      const matchesClub = !selectedClub || player.club === selectedClub;
      if (!matchesClub) return false;

      // 2. 검색어 필터 (선수 이름, 부수 숫자, 클럽명 검색 지원)
      if (!keyword) return true;
      const nameMatch = String(player.name || '').toLowerCase().includes(keyword);
      const displayClub = getDisplayClubName(player.club, t).toLowerCase();
      const rawClub = String(player.club || '').toLowerCase();
      return nameMatch || displayClub.includes(keyword) || rawClub.includes(keyword);
    });
  }, [globalPlayers, selectedClub, searchQuery, t]);

  const addPlayer = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }
    const isDuplicate = globalPlayers.some((p) => normalizeName(p) === normalizeName(trimmed));
    if (isDuplicate) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }
    updatePlayers([...globalPlayers, { name: trimmed, club: selectedClub || DEFAULT_CLUB_KEY }]);
    setName('');
  };

  // 선수 수정 모달 열기 (부수 분리 없이 원본 이름 그대로 세팅)
  const openEditModal = (player) => {
    setEditPlayerName(String(player?.name || '').trim());
    setEditClub(!player?.club || player.club === DEFAULT_CLUB_KEY ? '' : player.club);
    setEditingPlayer(player);
  };

  // 수정된 선수 정보 저장 및 기존에 개설된 모든 대회 문서 + roundsMap + brackets 서브컬렉션 일괄 동기화
  const handleSaveEditPlayer = async () => {
    if (!editingPlayer || isSyncingBrackets) return;
    const finalName = editPlayerName.trim();
    if (!finalName) {
      Alert.alert(t('notice'), t('enterName'));
      return;
    }

    const trimmedClub = editClub.trim();
    const finalClub = !trimmedClub || trimmedClub === t('defaultClub') ? DEFAULT_CLUB_KEY : trimmedClub;

    const isDuplicate = globalPlayers.some(
      (p) => p.name !== editingPlayer.name && normalizeName(p) === normalizeName(finalName)
    );
    if (isDuplicate) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }

    const oldName = editingPlayer.name;
    const updatedGlobal = globalPlayers.map((p) => {
      if (p.name !== oldName) return p;
      const { division, ...rest } = p;
      return { ...rest, name: finalName, club: finalClub };
    });

    setIsSyncingBrackets(true);
    try {
      await updatePlayers(updatedGlobal);

      // 이름이 변경된 경우 모든 대회 루트 문서(roundsMap 포함) 및 하위 brackets 서브컬렉션 문서 일괄 반영
      if (oldName !== finalName) {
        const tourneysSnap = await getDocs(collection(db, 'tournaments'));
        const syncTasks = [];

        await Promise.all(
          tourneysSnap.docs.map(async (tDoc) => {
            const { changed, updates } = buildRenamedTourneyUpdates(tDoc.data(), oldName, finalName);
            if (changed) {
              syncTasks.push(
                updateDoc(doc(db, 'tournaments', tDoc.id), {
                  ...updates,
                  updatedAt: serverTimestamp()
                })
              );
            }

            // 하위 brackets 서브컬렉션(rounds, roundsMap, entryList, seeds 등) 일괄 반영
            const bracketsSnap = await getDocs(collection(db, 'tournaments', tDoc.id, 'brackets'));
            bracketsSnap.forEach((bDoc) => {
              const bRes = buildRenamedBracketUpdates(bDoc.data(), oldName, finalName);
              if (bRes.changed) {
                syncTasks.push(
                  updateDoc(doc(db, 'tournaments', tDoc.id, 'brackets', bDoc.id), {
                    ...bRes.updates,
                    updatedAt: serverTimestamp()
                  })
                );
              }
            });
          })
        );

        if (syncTasks.length > 0) {
          await Promise.all(syncTasks);
        }
      }
    } catch (e) {
      console.error('Firestore existing tournaments & brackets player rename error:', e);
      Alert.alert(t('notice'), '공용 선수 DB는 수정되었으나 일부 대진표(brackets/roundsMap) 반영 중 오류가 발생했습니다.');
    } finally {
      setIsSyncingBrackets(false);
      setEditingPlayer(null);
    }
  };

  const addClub = () => {
    const trimmed = newClubName.trim();
    if (!trimmed || clubs.includes(trimmed)) return;
    setSelectedClub(trimmed);
    setNewClubName('');
    setIsAddClubModal(false);
    Alert.alert(t('notice'), t('clubCreateHint'));
  };

  const handleExportTarget = async (targetClub) => {
    const listToExport = targetClub === 'ALL' ? globalPlayers : globalPlayers.filter((p) => p.club === targetClub);
    if (listToExport.length === 0) return;
    const exportText = listToExport.map((p) => `[${getDisplayClubName(p.club, t)}] ${p.name}`).join('\n');
    try {
      await Share.share({ message: `[Player List - 전체 공용]\n${exportText}` });
      setIsExportModal(false);
    } catch (e) {}
  };

  const handleImport = () => {
    const rawLines = importText
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '' && !s.startsWith('[Player List'));
    if (rawLines.length === 0) {
      Alert.alert(t('notice'), t('noPlayerImport'));
      return;
    }
    const uniqueMap = new Map();
    globalPlayers.forEach((p) => uniqueMap.set(normalizeName(p), p));
    let addedCount = 0;
    rawLines.forEach((line) => {
      const match = line.match(/^\[([^\]]+)\]\s*(.+)$/);
      let pName = line;
      let pClub = selectedClub || DEFAULT_CLUB_KEY;
      if (match) {
        pClub = match[1].trim();
        pName = match[2].trim();
        if (pClub === t('defaultClub')) pClub = DEFAULT_CLUB_KEY;
      }
      const key = normalizeName(pName);
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, { name: pName, club: pClub });
        addedCount++;
      }
    });
    if (addedCount === 0) {
      Alert.alert(t('notice'), t('alreadyRegistered'));
      return;
    }

    if (Platform.OS === 'web') {
      const confirmed = window.confirm(`${t('import')}\n${t('importConfirm', { count: addedCount })}`);
      if (confirmed) {
        updatePlayers(Array.from(uniqueMap.values()));
        setImportText('');
        setIsImportModal(false);
      }
    } else {
      Alert.alert(t('import'), t('importConfirm', { count: addedCount }), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('apply'),
          onPress: () => {
            updatePlayers(Array.from(uniqueMap.values()));
            setImportText('');
            setIsImportModal(false);
          }
        }
      ]);
    }
  };

  const renderPlayerItem = ({ item }) => (
    <View style={styles.playerListItem}>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Text style={styles.playerListName}>{item.name}</Text>
        <Text style={styles.playerListSub}>[{getDisplayClubName(item.club, t)}]</Text>
      </View>
      <View style={styles.playerItemActions}>
        <TouchableOpacity style={styles.playerEditBtn} onPress={() => openEditModal(item)}>
          <Text style={{ color: '#1A73E8', fontWeight: 'bold' }}>{t('edit')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.playerDeleteBtn}
          onPress={() => updatePlayers(globalPlayers.filter((x) => x.name !== item.name))}
        >
          <Text style={{ color: '#EA4335', fontWeight: 'bold' }}>{t('delete')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const previewClubLabel = useMemo(() => {
    const trimmed = editClub.trim();
    return !trimmed || trimmed === t('defaultClub') ? t('defaultClub') : trimmed;
  }, [editClub, t]);

  return (
    <View style={styles.screenContainer}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t('playerManagerTitle')}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => setIsAddClubModal(true)} style={{ marginRight: 15 }}>
            <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('addClubBtn')}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setIsExportModal(true)}>
            <Text style={styles.backBtn}>{t('export')}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={{ height: 55 }}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.clubTabBar}
          contentContainerStyle={{ paddingHorizontal: 15, alignItems: 'center' }}
        >
          <TouchableOpacity
            style={[styles.clubTab, !selectedClub && styles.clubTabActive]}
            onPress={() => setSelectedClub(null)}
          >
            <Text style={[styles.clubTabText, !selectedClub && styles.clubTabTextActive]}>
              {t('all')} {globalPlayers.length}
            </Text>
          </TouchableOpacity>
          {clubs.map((c) => {
            const count = globalPlayers.filter((p) => p.club === c).length;
            const isActive = selectedClub === c;
            return (
              <TouchableOpacity
                key={c}
                style={[styles.clubTab, isActive && styles.clubTabActive]}
                onPress={() => setSelectedClub(c)}
              >
                <Text style={[styles.clubTabText, isActive && styles.clubTabTextActive]}>
                  {getDisplayClubName(c, t)} {count}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <View style={{ padding: 20, paddingBottom: 10 }}>
        {selectedClub && (
          <Text style={styles.addingToClubHint}>
            {t('addingToClubHint', { club: getDisplayClubName(selectedClub, t) })}
          </Text>
        )}
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder={t('nameInputPlaceholder')}
            placeholderTextColor="#999"
            value={name}
            onChangeText={setName}
            maxLength={15}
          />
          <TouchableOpacity style={styles.addBtn} onPress={addPlayer}>
            <Text style={styles.addBtnText}>{t('add')}</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity style={[styles.importBtn, { marginBottom: 10 }]} onPress={() => setIsImportModal(true)}>
          <Text style={styles.importBtnText}>{t('pasteListBtn')}</Text>
        </TouchableOpacity>

        {/* 🔍 실시간 선수 검색창 ('명단 텍스트로 일괄 추가' 버튼과 선수 목록 사이 배치) */}
        <View style={styles.searchBoxRow}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('searchPlayerPlaceholder')}
            placeholderTextColor="#999"
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity style={styles.searchClearBtn} onPress={() => setSearchQuery('')}>
              <Text style={styles.searchClearBtnText}>{t('clearSearch')}</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <FlatList
        data={displayedPlayers}
        keyExtractor={(item) => item.name}
        renderItem={renderPlayerItem}
        ListEmptyComponent={
          <View style={{ paddingVertical: 32, alignItems: 'center' }}>
            <Text style={{ color: '#888', fontSize: 14 }}>
              {searchQuery.trim()
                ? t('noSearchResults', { query: searchQuery.trim() })
                : t('noPlayersRegistered')}
            </Text>
          </View>
        }
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 50 }}
        initialNumToRender={20}
        maxToRenderPerBatch={20}
        windowSize={10}
      />

      {/* ✏️ 선수 정보(이름·클럽) 수정 모달 (부수 칸 제거 및 단일 이름 입력 통합) */}
      <Modal visible={!!editingPlayer} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 25 }]}>
            <Text style={[styles.sectionTitle, { fontSize: 18, marginBottom: 12 }]}>
              ✏️ {t('editPlayerTitle')}
            </Text>

            <View
              style={{
                backgroundColor: '#eef2f6',
                paddingVertical: 8,
                paddingHorizontal: 12,
                borderRadius: 8,
                marginBottom: 14
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: 'bold', color: '#1A73E8', textAlign: 'center' }}>
                {t('previewDisplayName', {
                  club: previewClubLabel,
                  name: editPlayerName.trim() || '-'
                })}
              </Text>
            </View>

            <View style={{ width: '100%', marginBottom: 14 }}>
              <Text style={styles.fieldLabel}>{t('playerNameLabel')}</Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    flex: 0,
                    width: '100%',
                    marginRight: 0,
                    backgroundColor: '#f9f9f9',
                    borderRadius: 8,
                    paddingHorizontal: 12
                  }
                ]}
                placeholder={t('playerNamePlaceholder')}
                placeholderTextColor="#999"
                value={editPlayerName}
                onChangeText={setEditPlayerName}
                maxLength={15}
              />
            </View>

            <Text style={styles.fieldLabel}>{t('playerClubLabel')}</Text>
            <TextInput
              style={[
                styles.input,
                {
                  flex: 0,
                  width: '100%',
                  marginRight: 0,
                  marginBottom: 10,
                  backgroundColor: '#f9f9f9',
                  borderRadius: 8,
                  paddingHorizontal: 12
                }
              ]}
              placeholder={t('playerClubPlaceholder')}
              placeholderTextColor="#999"
              value={editClub}
              onChangeText={setEditClub}
              maxLength={15}
            />

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 22, maxHeight: 42 }}
              contentContainerStyle={{ alignItems: 'center' }}
            >
              <TouchableOpacity
                style={[styles.smallTag, editClub.trim() === '' && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                onPress={() => setEditClub('')}
              >
                <Text style={{ fontSize: 12, fontWeight: 'bold', color: editClub.trim() === '' ? '#fff' : '#333' }}>
                  {t('defaultClub')}
                </Text>
              </TouchableOpacity>
              {clubs
                .filter((c) => c !== DEFAULT_CLUB_KEY)
                .map((c) => {
                  const isSelected = editClub.trim() === c;
                  return (
                    <TouchableOpacity
                      key={`edit-club-${c}`}
                      style={[styles.smallTag, isSelected && { backgroundColor: '#1A73E8', borderColor: '#1A73E8' }]}
                      onPress={() => setEditClub(c)}
                    >
                      <Text style={{ fontSize: 12, fontWeight: 'bold', color: isSelected ? '#fff' : '#333' }}>{c}</Text>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>

            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                disabled={isSyncingBrackets}
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 13, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setEditingPlayer(null)}
              >
                <Text style={{ fontWeight: 'bold', color: '#333' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={isSyncingBrackets}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: isSyncingBrackets ? '#93C5FD' : '#1A73E8',
                    padding: 13,
                    borderRadius: 8,
                    flex: 1,
                    alignItems: 'center'
                  }
                ]}
                onPress={handleSaveEditPlayer}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>
                  {isSyncingBrackets ? '대진표 반영 중...' : t('saveChanges')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isExportModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { maxHeight: '70%', padding: 25 }]}>
            <Text style={styles.sectionTitle}>{t('exportSelectTitle')}</Text>
            <ScrollView style={{ marginTop: 10, marginBottom: 20 }}>
              <TouchableOpacity style={styles.exportListItem} onPress={() => handleExportTarget('ALL')}>
                <Text style={styles.exportListText}>
                  🌟 {t('exportAllPlayers')} ({globalPlayers.length})
                </Text>
              </TouchableOpacity>
              {clubs.map((c) => {
                const count = globalPlayers.filter((p) => p.club === c).length;
                return (
                  <TouchableOpacity key={c} style={styles.exportListItem} onPress={() => handleExportTarget(c)}>
                    <Text style={styles.exportListText}>
                      📁 [{getDisplayClubName(c, t)}] ({count})
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center' }]}
              onPress={() => setIsExportModal(false)}
            >
              <Text>{t('cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={isImportModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '60%' }]}>
            <Text style={styles.sectionTitle}>{t('pasteListTitle')}</Text>
            <TextInput
              style={styles.textArea}
              multiline
              placeholder={t('pastePlaceholder')}
              placeholderTextColor="#999"
              value={importText}
              onChangeText={setImportText}
            />
            <View style={{ flexDirection: 'row', marginTop: 20 }}>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#ccc', padding: 10, borderRadius: 5, marginRight: 10 }]}
                onPress={() => setIsImportModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, { backgroundColor: '#1A73E8', padding: 10, borderRadius: 5 }]}
                onPress={handleImport}
              >
                <Text style={{ color: '#fff' }}>{t('import')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isAddClubModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('newClubTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('clubNamePlaceholder')}
              placeholderTextColor="#999"
              value={newClubName}
              onChangeText={setNewClubName}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddClubModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addClub}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 7. 전체 대회 공용 선수 관리 DB 화면 끝까지






// Part 8. 토너먼트(본선) 편성 및 실시간 대진표
// 주요 내용: 개별 경기 카드(TournamentMatchCard)  운영자 설정 뷰: 그룹 추가/삭제, 리그전 순위 자동 연동(handleImportLeague), 인원·부전승 계산, 시드 수동 배정, 대진표 생성(startTournament) 실시간 대진표 보드: 토너먼트 대진표 잠금 및 영구 보존(toggleTournamentLock, preservedSnapshot), 승자 선택 및 상위 라운드 진출·번복 경고(selectWinner), 전체 대진표 이미지 캡처/인쇄, 1:1 개별 경기 기록지 이미지 저장(singleScorecardRef)



// ==========================================
// 🏆 토너먼트 (운영자: 편성/승자입력/잠금·영구보존, 진행자: 승자입력/수정, 일반유저: 실시간 대진표 관전)
// ==========================================
const TournamentMatchCard = React.memo(({ m, rIdx, mIdx, isFinal, canScore, isLocked, onSelect }) => {
  const { t } = useContext(TranslationContext);
  if (!m || (m.p1 === 'BYE' && m.p2 === 'BYE')) return <View style={[styles.matchWrapper, { opacity: 0 }]} />;

  const p1Display = m.p1 === 'WAITING' ? t('waiting') : m.p1 === 'BYE' ? t('bye') : m.p1;
  const p2Display = m.p2 === 'WAITING' ? t('waiting') : m.p2 === 'BYE' ? t('bye') : m.p2;
  const isDisabled =
    Boolean(isLocked) ||
    !canScore ||
    m.p1 === 'WAITING' ||
    m.p2 === 'WAITING' ||
    m.p1 === 'BYE' ||
    m.p2 === 'BYE';

  return (
    <View style={styles.matchWrapper}>
      <TouchableOpacity
        style={[
          styles.treeMatchCard,
          m.winner && { borderColor: '#34A853' },
          isLocked && styles.treeMatchCardLocked
        ]}
        disabled={isDisabled}
        onPress={() => onSelect(rIdx, mIdx, m.p1, m.p2)}
      >
        <View style={[styles.playerSlot, m.winner === m.p1 && styles.winnerSlot]}>
          <Text style={[styles.treePlayerText, m.winner === m.p1 && { color: '#fff', fontWeight: 'bold' }]}>
            {p1Display}
          </Text>
        </View>
        <View style={styles.treeDivider} />
        <View style={[styles.playerSlot, m.winner === m.p2 && styles.winnerSlot]}>
          <Text style={[styles.treePlayerText, m.winner === m.p2 && { color: '#fff', fontWeight: 'bold' }]}>
            {p2Display}
          </Text>
        </View>
      </TouchableOpacity>
      {!isFinal && <View style={styles.connectorLine} />}
    </View>
  );
});

function TournamentScreen({ setScreen }) {
  const { t } = useContext(TranslationContext);
  const { user, userName, isAdmin, isScorer, canScore, activeTourneyId } = useContext(AuthContext);
  const {
    globalPlayers,
    leagueSessions,
    rankingSystem,
    tourneySessions: sessions,
    updateTourneySessions: setSessions
  } = useContext(TournamentContext);

  const [activeSessionId, setActiveSessionId] = useState(sessions[0]?.id || null);
  const [selectedClub, setSelectedClub] = useState(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState(null);
  const [isTourneySaveModal, setIsTourneySaveModal] = useState(false);
  const [isAddSessionModal, setIsAddSessionModal] = useState(false);
  const [sessionNameInput, setSessionNameInput] = useState('');

  // 실시간 자동 저장 상태 ('idle' | 'saving' | 'saved' | 'error') 및 부서별 실시간 대진표 스냅샷
  const [syncStatus, setSyncStatus] = useState('idle');
  const [liveBracketDoc, setLiveBracketDoc] = useState(null);

  const captureViewRef = useRef();
  const singleScorecardRef = useRef();

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [sessions, activeSessionId]);

  const baseActiveSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];
  const activeDivision = baseActiveSession?.name || ''; // '통합부' | '상위부' | '하위부' 등 부서 키 통일

  // 1. 관전/대기 화면 및 실시간 동기화: 선택된 부서(activeDivision) 실시간 구독(onSnapshot)
  useEffect(() => {
    if (!activeTourneyId || !activeDivision) {
      setLiveBracketDoc(null);
      return;
    }

    const bracketRef = doc(db, 'tournaments', activeTourneyId, 'brackets', activeDivision);
    const unsubscribe = onSnapshot(
      bracketRef,
      (docSnap) => {
        if (docSnap.exists()) {
          setLiveBracketDoc(docSnap.data());
        } else {
          setLiveBracketDoc(null);
        }
      },
      (err) => {
        console.warn('Tournament bracket onSnapshot error:', err);
      }
    );

    return () => unsubscribe();
  }, [activeTourneyId, activeDivision]);

  // 상위 tourneySessions 상태와 서브컬렉션 brackets/{division} 실시간 데이터 병합 (잠금·영구보존 상태 포함)
  const activeSession = useMemo(() => {
    if (!baseActiveSession) return null;
    if (
      liveBracketDoc &&
      liveBracketDoc.division === baseActiveSession.name &&
      Array.isArray(liveBracketDoc.rounds)
    ) {
      const remoteCreated = Boolean(liveBracketDoc.isCreated && liveBracketDoc.rounds.length > 0);
      return {
        ...baseActiveSession,
        isActive: typeof liveBracketDoc.isActive === 'boolean' ? liveBracketDoc.isActive : remoteCreated,
        size: liveBracketDoc.size || baseActiveSession.size,
        entryList: liveBracketDoc.entryList || baseActiveSession.entryList,
        rounds: liveBracketDoc.rounds,
        isLocked:
          typeof liveBracketDoc.isLocked === 'boolean'
            ? liveBracketDoc.isLocked
            : Boolean(baseActiveSession.isLocked),
        isPermanent:
          typeof liveBracketDoc.isPermanent === 'boolean'
            ? liveBracketDoc.isPermanent
            : Boolean(baseActiveSession.isPermanent),
        lockedAt: liveBracketDoc.lockedAt ?? baseActiveSession.lockedAt ?? null,
        lockedBy: liveBracketDoc.lockedBy ?? baseActiveSession.lockedBy ?? null,
        preservedSnapshot: liveBracketDoc.preservedSnapshot ?? baseActiveSession.preservedSnapshot ?? null
      };
    }
    return {
      ...baseActiveSession,
      isLocked: Boolean(baseActiveSession.isLocked),
      isPermanent: Boolean(baseActiveSession.isPermanent),
      lockedAt: baseActiveSession.lockedAt ?? null,
      lockedBy: baseActiveSession.lockedBy ?? null,
      preservedSnapshot: baseActiveSession.preservedSnapshot ?? null
    };
  }, [baseActiveSession, liveBracketDoc]);

  const isBracketLocked = Boolean(activeSession?.isLocked);
  const isBracketPermanent = Boolean(activeSession?.isPermanent);

  // 2. 토너먼트 대진표 생성·승자 입력·잠금·초기화 시 Firestore 자동 병합 저장 (setDoc merge: true)
  const saveTournamentBracket = useCallback(
    async (targetSession, nextAllSessions) => {
      if (!canScore || !activeTourneyId || !targetSession) return;
      const division = targetSession.name;
      const isCreated = Boolean(targetSession.isActive && targetSession.rounds && targetSession.rounds.length > 0);

      try {
        setSyncStatus('saving');
        const bracketRef = doc(db, 'tournaments', activeTourneyId, 'brackets', division);
        const tourneyRef = doc(db, 'tournaments', activeTourneyId);

        await Promise.all([
          setDoc(
            bracketRef,
            {
              division,
              sessionId: targetSession.id,
              size: targetSession.size || 4,
              entryList: targetSession.entryList || [],
              rounds: targetSession.rounds || [],
              isActive: Boolean(targetSession.isActive),
              isCreated,
              isLocked: Boolean(targetSession.isLocked),
              isPermanent: Boolean(targetSession.isPermanent),
              lockedAt: targetSession.lockedAt || null,
              lockedBy: targetSession.lockedBy || null,
              preservedSnapshot: targetSession.preservedSnapshot || null,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          ),
          setDoc(
            tourneyRef,
            {
              tourneySessions: nextAllSessions,
              updatedAt: serverTimestamp()
            },
            { merge: true }
          )
        ]);
        setSyncStatus('saved');
      } catch (error) {
        console.error('토너먼트 대진표 저장 실패:', error);
        setSyncStatus('error');
        Alert.alert('저장 오류', '대진표 저장 중 오류가 발생했습니다. 상단 저장 배지를 눌러 다시 시도해주세요.');
      }
    },
    [canScore, activeTourneyId]
  );

  const updateActiveSession = (newProps) => {
    if (!canScore || !activeSession) return;
    const mergedTarget = { ...activeSession, ...newProps };
    const updated = sessions.map((s) => (s.id === activeSession.id ? mergedTarget : s));
    setSessions(updated);
    saveTournamentBracket(mergedTarget, updated);
  };

  // 토너먼트 대진표 잠금 및 영구 보존 토글 (운영자·최고관리자 전용)
  const toggleTournamentLock = () => {
    if (!isAdmin || !activeSession) return;
    const willLock = !isBracketLocked;
    const lockerName =
      (userName && userName.trim()) || user?.email || '관리자';

    if (willLock) {
      const title = '토너먼트 대진표 잠금 및 영구 보존';
      const desc = `'${activeSession.name}' 대진표를 잠그면 시드 변경, 대진 초기화, 승자 수정이 차단되며 현재 대진 기록이 영구 보존 스냅샷으로 저장됩니다. 진행하시겠습니까?`;
      const applyLock = () => {
        const snapshotJson = JSON.stringify({
          division: activeSession.name,
          size: activeSession.size,
          entryList: activeSession.entryList || [],
          rounds: activeSession.rounds || [],
          lockedBy: lockerName,
          preservedAt: new Date().toISOString()
        });
        updateActiveSession({
          isLocked: true,
          isPermanent: true,
          lockedAt: new Date().toISOString(),
          lockedBy: lockerName,
          preservedSnapshot: snapshotJson
        });
        Alert.alert('잠금 및 영구 보존 완료', `'${activeSession.name}' 대진표가 잠금 보호 및 영구 보존 처리되었습니다.`);
      };

      if (Platform.OS === 'web') {
        if (window.confirm(`${title}\n\n${desc}`)) applyLock();
      } else {
        Alert.alert(title, desc, [
          { text: t('cancel'), style: 'cancel' },
          { text: '잠금 · 영구보존', onPress: applyLock }
        ]);
      }
    } else {
      const title = '토너먼트 대진표 잠금 해제';
      const desc = `'${activeSession.name}' 대진표의 잠금을 해제하시겠습니까? (기존 영구 보존 스냅샷 아카이브는 유지되며, 실시간 대진 수정이 다시 허용됩니다.)`;
      const applyUnlock = () => {
        updateActiveSession({
          isLocked: false
        });
        Alert.alert('잠금 해제됨', `'${activeSession.name}' 대진표 잠금이 해제되었습니다.`);
      };

      if (Platform.OS === 'web') {
        if (window.confirm(`${title}\n\n${desc}`)) applyUnlock();
      } else {
        Alert.alert(title, desc, [
          { text: t('cancel'), style: 'cancel' },
          { text: '잠금 해제', onPress: applyUnlock }
        ]);
      }
    }
  };

  // 저장 상태 배지 및 수동 재동기화 트리거 버튼
  const renderSyncBadge = () => {
    if (!canScore) return null;
    const label =
      syncStatus === 'saving'
        ? t('syncSaving')
        : syncStatus === 'error'
        ? t('syncError')
        : t('syncSaved');
    const bg = syncStatus === 'saving' ? '#FFF8E1' : syncStatus === 'error' ? '#FDECEA' : '#EAF3DE';
    const color = syncStatus === 'saving' ? '#F57F17' : syncStatus === 'error' ? '#EA4335' : '#2E7D32';

    return (
      <TouchableOpacity
        onPress={() => activeSession && saveTournamentBracket(activeSession, sessions)}
        style={{
          paddingVertical: 4,
          paddingHorizontal: 8,
          borderRadius: 12,
          backgroundColor: bg,
          borderWidth: 1,
          borderColor: color
        }}
      >
        <Text style={{ fontSize: 11, fontWeight: 'bold', color }}>{label}</Text>
      </TouchableOpacity>
    );
  };

  const clubs = useMemo(() => {
    const set = new Set(globalPlayers.map((p) => p.club || DEFAULT_CLUB_KEY));
    return [...set].sort();
  }, [globalPlayers]);

  const addNewSession = () => {
    if (!isAdmin) return;
    const sName = sessionNameInput.trim() || `${sessions.length + 1}조`;
    const newS = {
      id: Date.now().toString(),
      name: sName,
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
      rounds: [],
      isLocked: false,
      isPermanent: false,
      lockedAt: null,
      lockedBy: null,
      preservedSnapshot: null
    };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin) return;
    if (isBracketLocked || isBracketPermanent) {
      Alert.alert(
        '영구 보존 보호됨',
        '잠금 및 영구 보존된 토너먼트 그룹은 삭제할 수 없습니다. 삭제가 필요하면 먼저 잠금을 해제하세요.'
      );
      return;
    }
    if (sessions.length <= 1) {
      Alert.alert(t('error'), '최소 1개의 그룹은 있어야 합니다.');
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

  // 현재 대회의 실시간 리그전 순위를 직접 연동 (운영자 전용)
  const handleImportLeague = () => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      Alert.alert('대진표 잠금 보호 중', '대진표가 잠겨 있어 리그전 순위를 다시 불러올 수 없습니다.');
      return;
    }
    let extracted = [];
    let rankGroups = {};
    const min = parseInt(activeSession.rankStart, 10) || 1;
    const max = parseInt(activeSession.rankEnd, 10) || 1;

    leagueSessions.forEach((s) => {
      const matchMap = {};
      (s.matches || []).forEach((m) => {
        matchMap[getMatchKey(m.p1, m.p2)] = m;
      });
      const st = calculateStandingsData(s.players || [], s.matches || [], rankingSystem, matchMap, s.tieBreakers || {});
      st.forEach((p) => {
        if (p.rank >= min && p.rank <= max) {
          extracted.push(p.name);
          if (!rankGroups[p.internalRank]) rankGroups[p.internalRank] = [];
          rankGroups[p.internalRank].push(p.name);
        }
      });
    });

    if (extracted.length === 0) {
      Alert.alert(t('notice'), t('noImportData'));
      return;
    }

    let newSeeds = {};
    let currentSeed = 1;
    const sortedRanks = Object.keys(rankGroups)
      .map(Number)
      .sort((a, b) => a - b);

    sortedRanks.forEach((r) => {
      const playersInRank = rankGroups[r];
      playersInRank.forEach((player) => {
        newSeeds[currentSeed] = player;
        currentSeed++;
      });
    });

    updateActiveSession({ importedPlayers: extracted, numPlayers: String(extracted.length), seeds: newSeeds });
    Alert.alert(t('notice'), t('importSuccess', { count: extracted.length }));
  };

  const bracketSize = useMemo(() => {
    const n = parseInt(activeSession?.numPlayers, 10) || 0;
    if (n <= 2) return 2;
    if (n <= 4) return 4;
    if (n <= 8) return 8;
    if (n <= 16) return 16;
    if (n <= 32) return 32;
    if (n <= 64) return 64;
    if (n <= 128) return 128;
    return 256;
  }, [activeSession?.numPlayers]);

  const numByes = useMemo(
    () => Math.max(0, bracketSize - (parseInt(activeSession?.numPlayers, 10) || 0)),
    [bracketSize, activeSession?.numPlayers]
  );

  const seedHints = useMemo(() => {
    const total = parseInt(activeSession?.numPlayers, 10) || 0;
    if (total > 256) return [];
    if (activeSession?.importMode) {
      let hints = [];
      for (let i = 0; i < total; i++) hints.push(`${i + 1}순위`);
      return hints;
    }
    const groups = parseInt(activeSession?.numGroups, 10) || 1;
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    let hints = [];
    let rank = 1;
    let groupIdx = 0;
    let forward = true;
    for (let i = 0; i < total; i++) {
      hints.push(t('groupRank', { group: alphabet[groupIdx % 26], rank: rank }));
      if (forward) {
        groupIdx++;
        if (groupIdx >= groups) {
          groupIdx = groups - 1;
          forward = false;
          rank++;
        }
      } else {
        groupIdx--;
        if (groupIdx < 0) {
          groupIdx = 0;
          forward = true;
          rank++;
        }
      }
    }
    return hints;
  }, [activeSession?.numPlayers, activeSession?.numGroups, activeSession?.importMode, t]);

  const startTournament = () => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      Alert.alert('대진표 잠금 보호 중', '잠금 및 영구 보존된 대진표는 새로 생성할 수 없습니다. 먼저 [잠금 해제]를 진행하세요.');
      return;
    }
    const n = parseInt(activeSession.numPlayers, 10) || 0;
    if (n < 2) {
      Alert.alert(t('error'), t('minPlayersReq'));
      return;
    }
    if (n > 256) {
      Alert.alert(t('error'), t('maxPlayersReq'));
      updateActiveSession({ numPlayers: '256' });
      return;
    }

    let seedsList = new Array(bracketSize).fill('BYE');
    const assignedNames = Object.values(activeSession.seeds || {}).filter((p) => p !== 'UNSELECTED');

    Object.keys(activeSession.seeds || {}).forEach((seedNum) => {
      if (activeSession.seeds[seedNum] !== 'UNSELECTED') {
        seedsList[parseInt(seedNum, 10) - 1] = activeSession.seeds[seedNum];
      }
    });

    const pool =
      activeSession.importMode && activeSession.importedPlayers
        ? activeSession.importedPlayers
        : globalPlayers.map((p) => p.name);

    const remainingPlayers = shuffleArray(pool.filter((name) => !assignedNames.includes(name)));
    let remainIdx = 0;
    for (let i = 0; i < n; i++) {
      if (seedsList[i] === 'BYE' && remainIdx < remainingPlayers.length) {
        seedsList[i] = remainingPlayers[remainIdx++];
      }
    }

    const order = getStandardBracketOrder(bracketSize);
    let entryList = new Array(bracketSize).fill('BYE');
    for (let i = 0; i < bracketSize; i++) {
      entryList[i] = seedsList[order[i] - 1];
    }

    let initialRounds = [];
    let currentRoundSize = bracketSize;
    while (currentRoundSize >= 2) {
      let matchCount = currentRoundSize / 2;
      let roundMatches = [];
      for (let i = 0; i < matchCount; i++) {
        if (currentRoundSize === bracketSize) {
          let p1 = entryList[i * 2] || 'WAITING';
          let p2 = entryList[i * 2 + 1] || 'WAITING';
          let winner = p1 !== 'BYE' && p2 === 'BYE' ? p1 : p2 !== 'BYE' && p1 === 'BYE' ? p2 : null;
          if (p1 === 'BYE' && p2 === 'BYE') winner = 'BYE';
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1, p2, winner });
        } else {
          roundMatches.push({ id: `R${currentRoundSize}-M${i}`, p1: 'WAITING', p2: 'WAITING', winner: null });
        }
      }
      initialRounds.push(roundMatches);
      currentRoundSize /= 2;
    }
    for (let i = 0; i < initialRounds[0].length; i++) {
      if (initialRounds[0][i].winner && initialRounds[1]) {
        let nIdx = Math.floor(i / 2);
        let nPos = i % 2 === 0 ? 'p1' : 'p2';
        initialRounds[1][nIdx][nPos] = initialRounds[0][i].winner;
      }
    }
    updateActiveSession({ size: bracketSize, entryList, rounds: initialRounds, isActive: true });
  };

  // 승자 선택 및 수정 (최고 관리자·운영자·진행자 가능 — 대진표 잠금 시 엄격 차단)
  const selectWinner = (name) => {
    if (isBracketLocked) {
      Alert.alert('대진표 잠금 보호 중', '잠금 및 영구 보존된 대진표는 승자 결과를 변경할 수 없습니다.');
      setModalVisible(false);
      return;
    }
    if (!canScore || !selectedMatch || !name || name === 'WAITING' || name === 'BYE') return;
    let newRounds = JSON.parse(JSON.stringify(activeSession.rounds));
    const { rIdx, mIdx } = selectedMatch;
    const oldWinner = newRounds[rIdx][mIdx].winner;

    let isDownstreamPlayed = false;
    if (oldWinner && oldWinner !== name) {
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

      processWin(name, rIdx, mIdx);
      updateActiveSession({ rounds: newRounds });
      setModalVisible(false);
      setSelectedMatch(null);
    };

    if (isDownstreamPlayed) {
      if (Platform.OS === 'web') {
        if (
          window.confirm(
            '경고\n이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드의 경기 결과가 모두 초기화됩니다.\n정말 번복하시겠습니까?'
          )
        ) {
          applyWin();
        }
      } else {
        Alert.alert(
          '경고',
          '이미 상위 라운드가 진행 중입니다.\n승자를 번복하면 연관된 상위 라운드의 경기 결과가 모두 초기화됩니다.\n정말 번복하시겠습니까?',
          [
            { text: '취소', style: 'cancel' },
            { text: '확인', style: 'destructive', onPress: applyWin }
          ]
        );
      }
    } else {
      applyWin();
    }
  };

  const resetTournament = () => {
    if (!isAdmin) return;
    if (isBracketLocked) {
      Alert.alert(
        '영구 보존 보호됨',
        '이 토너먼트 대진표는 잠금 및 영구 보존 상태이므로 초기화할 수 없습니다. 초기화가 필요하면 먼저 [잠금 해제]를 실행하세요.'
      );
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        updateActiveSession({ rounds: [], entryList: [], isActive: false });
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('reset'),
          style: 'destructive',
          onPress: () => {
            updateActiveSession({ rounds: [], entryList: [], isActive: false });
          }
        }
      ]);
    }
  };

  const captureAndSaveImage = async (targetRef, isLarge = false) => {
    try {
      if (!targetRef.current) return;
      Keyboard.dismiss();
      const captureQuality = isLarge ? 0.4 : 0.8;
      const localUri = await captureRef(targetRef, { format: 'png', quality: captureQuality });

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `탁구대회_결과_${Date.now()}.png`;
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
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  const handlePrint = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web') {
      window.print();
    } else {
      Alert.alert('알림', 'PC 환경에서만 인쇄 기능이 지원됩니다.');
    }
  };

  const shareResults = async () => {
    const rounds = activeSession?.rounds;
    if (!rounds || rounds.length === 0) return;
    const finalRound = rounds[rounds.length - 1];
    const semiRound = rounds.length > 1 ? rounds[rounds.length - 2] : null;

    if (!finalRound[0] || !finalRound[0].winner) {
      Alert.alert(t('notice'), t('notFinished'));
      return;
    }

    const winner = finalRound[0].winner;
    const runnerUp = finalRound[0].p1 === winner ? finalRound[0].p2 : finalRound[0].p1;
    let thirdPlaces = [];
    if (semiRound) {
      semiRound.forEach((m) => {
        if (m && m.winner) {
          const loser = m.p1 === m.winner ? m.p2 : m.p1;
          if (loser && loser !== 'WAITING' && loser !== 'BYE') thirdPlaces.push(loser);
        }
      });
    }

    const msg = t('tourneyResultText', {
      groupName: activeSession.name,
      winner,
      runnerUp,
      thirds: thirdPlaces.join(', ') || t('none')
    });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard.writeText(msg);
      Alert.alert('알림', '결과가 클립보드에 복사되었습니다. (Ctrl+V로 붙여넣으세요)');
    } else {
      try {
        await Share.share({ message: msg });
      } catch (e) {}
    }
  };

  const hasActiveBracket = activeSession?.isActive && activeSession?.rounds && activeSession.rounds.length > 0;

  // 진행자(!isAdmin) 및 일반 관전자는 설정 화면 없이 대진표 보드 뷰로만 진입
  if (hasActiveBracket || !isAdmin) {
    const rounds = activeSession?.rounds || [];

    return (
      <View style={styles.screenContainer}>
        <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
          {isAdmin ? (
            <TouchableOpacity
              onPress={() => {
                if (isBracketLocked) {
                  Alert.alert(
                    '대진표 잠금 보호 중',
                    '잠금 및 영구 보존된 상태에서는 편성 설정 화면으로 돌아갈 수 없습니다. 먼저 [잠금 해제]를 실행하세요.'
                  );
                  return;
                }
                updateActiveSession({ isActive: false });
              }}
            >
              <Text style={[styles.backBtn, isBracketLocked && { color: '#9CA3AF' }]}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">
            {isBracketLocked ? '🔒 ' : ''}
            {t('bracketBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {renderSyncBadge()}
            {isAdmin && !isBracketLocked && (
              <TouchableOpacity onPress={resetTournament}>
                <Text style={[styles.backBtn, { color: '#EA4335' }]}>{t('reset')}</Text>
              </TouchableOpacity>
            )}
          </View>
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
                onPress={() => setActiveSessionId(s.id)}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.isLocked ? '🔒 ' : ''}
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* 🔒 토너먼트 대진표 잠금 및 영구 보존 상태 배너 */}
        {hasActiveBracket && (
          <View style={[styles.lockBanner, isBracketLocked ? styles.lockBannerLocked : styles.lockBannerUnlocked]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text
                style={[
                  styles.lockBannerText,
                  { color: isBracketLocked ? '#991B1B' : '#065F46' }
                ]}
              >
                {isBracketLocked
                  ? `🔒 잠금 및 영구 보존됨 (${activeSession?.lockedBy || '관리자'}) — 대진 수정 및 초기화 차단`
                  : isBracketPermanent
                  ? '🔓 잠금 해제됨 (영구 보존 스냅샷 보관 중 — 경기 결과 수정 가능)'
                  : '🔓 편집 가능 상태 — 경기 완료 후 잠금을 설정하면 대진표가 영구 보존됩니다.'}
              </Text>
            </View>
            {isAdmin && (
              <TouchableOpacity
                style={[
                  styles.lockToggleBtn,
                  isBracketLocked ? styles.lockToggleBtnUnlock : styles.lockToggleBtnLock
                ]}
                onPress={toggleTournamentLock}
              >
                <Text style={styles.lockToggleBtnText}>
                  {isBracketLocked ? '🔓 잠금 해제' : '🔒 잠금·영구보존'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {!hasActiveBracket ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 }}>
            <Text style={{ fontSize: 16, color: '#666', textAlign: 'center', lineHeight: 24 }}>
              {t('waitingTourneyStart', { groupName: activeSession?.name || '' })}
            </Text>
          </View>
        ) : (
          <>
            <ScrollView horizontal={false} removeClippedSubviews={true} style={{ flex: 1, backgroundColor: '#fcfcfc' }}>
              <ScrollView
                horizontal={true}
                removeClippedSubviews={true}
                contentContainerStyle={{ padding: 20, paddingBottom: 400 }}
              >
                <View ref={captureViewRef} collapsable={false} style={styles.bracketBoard}>
                  <Text style={[styles.roundTitle, { position: 'absolute', top: 10, left: 20, fontSize: 18 }]}>
                    {t('tournamentBracket', { groupName: activeSession.name, size: activeSession.size })}
                  </Text>
                  <View style={{ flexDirection: 'row', marginTop: 40 }}>
                    {rounds.map((round, rIdx) => {
                      const isFinal = rIdx === rounds.length - 1;
                      const roundName = isFinal
                        ? t('finals')
                        : t('roundOf', { size: Math.pow(2, rounds.length - rIdx) });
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
                                isLocked={isBracketLocked}
                                onSelect={(r, mId, p1, p2) => {
                                  if (isBracketLocked) {
                                    Alert.alert('대진표 잠금 보호 중', '잠금 및 영구 보존된 대진표는 수정할 수 없습니다.');
                                    return;
                                  }
                                  if (!canScore) return;
                                  setSelectedMatch({ rIdx: r, mIdx: mId, p1, p2 });
                                  setModalVisible(true);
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

            <View
              style={{
                flexDirection: 'row',
                padding: 15,
                paddingBottom: Platform.OS === 'android' ? 60 : 45,
                backgroundColor: '#fff',
                borderTopWidth: 1,
                borderColor: '#eee'
              }}
            >
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareResults}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginLeft: 8, marginRight: 8 }]}
                onPress={() => setIsTourneySaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]} onPress={handlePrint}>
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        <Modal visible={isTourneySaveModal} transparent animationType="fade">
          <View style={styles.modalBg}>
            <View style={styles.modalBox}>
              <Text style={styles.sectionTitle}>{t('selectSaveOption')}</Text>
              <TouchableOpacity
                style={styles.exportListItem}
                onPress={() => {
                  captureAndSaveImage(captureViewRef, activeSession.size >= 64);
                  setIsTourneySaveModal(false);
                }}
              >
                <Text style={styles.exportListText}>📸 {t('saveFullImage')}</Text>
              </TouchableOpacity>

              <Text style={{ fontSize: 12, color: '#EA4335', marginTop: 15, textAlign: 'center' }}>
                ※ 웹 브라우저나 대규모 대진표(64강 이상) 캡처 시 화면이 잘릴 수 있습니다. 가급적 [결과 인쇄하기(PDF
                저장)]를 권장합니다.
              </Text>

              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                ]}
                onPress={() => setIsTourneySaveModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {canScore && (
          <Modal visible={modalVisible} transparent animationType="fade">
            <View style={styles.modalBg}>
              <View style={styles.modalBox}>
                <Text style={{ fontSize: 18, fontWeight: 'bold', marginBottom: 20 }}>{t('selectWinner')}</Text>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', width: '100%' }}>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => selectWinner(selectedMatch?.p1)}>
                    <Text style={styles.winnerBtnText}>
                      {selectedMatch?.p1 === 'WAITING' ? t('wait') : selectedMatch?.p1 || t('wait')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.winnerBtn} onPress={() => selectWinner(selectedMatch?.p2)}>
                    <Text style={styles.winnerBtnText}>
                      {selectedMatch?.p2 === 'WAITING' ? t('wait') : selectedMatch?.p2 || t('wait')}
                    </Text>
                  </TouchableOpacity>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    marginTop: 30,
                    justifyContent: 'center',
                    alignItems: 'center',
                    gap: 30
                  }}
                >
                  <TouchableOpacity onPress={() => setModalVisible(false)}>
                    <Text style={{ color: '#888', fontSize: 16 }}>{t('cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => captureAndSaveImage(singleScorecardRef, false)}>
                    <Text style={{ color: '#1A73E8', fontSize: 16, fontWeight: 'bold' }}>대진표 저장(출력)</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}

        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, opacity: 0.01, zIndex: -1 }}>
          <View ref={singleScorecardRef} collapsable={false} style={{ width: 400, backgroundColor: '#fff', padding: 20 }}>
            {selectedMatch &&
              hasActiveBracket &&
              (() => {
                const rIdx = selectedMatch.rIdx;
                const isFinal = rIdx === activeSession.rounds.length - 1;
                const roundName = isFinal
                  ? t('finals')
                  : t('roundOf', { size: Math.pow(2, activeSession.rounds.length - rIdx) });
                const matchNum = selectedMatch.mIdx + 1;
                const p1Display = selectedMatch.p1 === 'WAITING' ? t('waiting') : selectedMatch.p1;
                const p2Display = selectedMatch.p2 === 'WAITING' ? t('waiting') : selectedMatch.p2;

                return (
                  <View style={{ width: '100%', borderWidth: 2, borderColor: '#000', padding: 15, borderRadius: 10 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold', textAlign: 'center', marginBottom: 20 }}>
                      {t('matchScorecardTitle', { groupName: activeSession?.name })}
                    </Text>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        borderBottomWidth: 1,
                        borderColor: '#ccc',
                        paddingBottom: 10,
                        marginBottom: 15
                      }}
                    >
                      <Text style={{ fontSize: 16, fontWeight: 'bold' }}>
                        {roundName} - {matchNum}경기
                      </Text>
                      <Text style={{ fontSize: 14 }}>{t('matchRefAndTable', { ref: '________' })}</Text>
                    </View>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-around',
                        alignItems: 'center',
                        marginBottom: 20
                      }}
                    >
                      <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                        {p1Display}
                      </Text>
                      <Text style={{ fontSize: 16, color: '#666', marginHorizontal: 10 }}>VS</Text>
                      <Text style={{ fontSize: 20, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                        {p2Display}
                      </Text>
                    </View>
                    {[1, 2, 3, 4, 5].map((g) => (
                      <View
                        key={`g-${g}`}
                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}
                      >
                        <Text style={{ width: 60, fontSize: 14, fontWeight: '500', color: '#555' }}>
                          {t('gameNum', { num: g })}
                        </Text>
                        <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                        <Text style={{ marginHorizontal: 15, fontSize: 16 }}> : </Text>
                        <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      </View>
                    ))}
                    <View
                      style={{
                        borderTopWidth: 2,
                        borderColor: '#000',
                        paddingTop: 15,
                        marginTop: 10,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <Text style={{ fontWeight: 'bold', marginRight: 15, fontSize: 14 }}>{t('finalScore')}</Text>
                      <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 10, fontSize: 16 }}>:</Text>
                      <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                    </View>
                    <View style={{ marginTop: 15, alignItems: 'center' }}>
                      <Text style={{ fontWeight: 'bold', fontSize: 14 }}>{t('finalWinner')}</Text>
                    </View>
                  </View>
                );
              })()}
          </View>
        </View>
      </View>
    );
  }

  // 운영자 전용: 토너먼트 시드 설정 화면
  return (
    <View style={styles.screenContainer}>
      <View style={[styles.header, { flexWrap: 'wrap', gap: 6 }]}>
        <TouchableOpacity onPress={() => setScreen('Home')}>
          <Text style={styles.backBtn}>{t('backToMain')}</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="tail">
          {t('tournamentSetupTitle', { groupName: activeSession?.name || '' })}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {renderSyncBadge()}
          {activeSession?.rounds && activeSession.rounds.length > 0 && (
            <TouchableOpacity onPress={() => updateActiveSession({ isActive: true })}>
              <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('goToActiveGame')}</Text>
            </TouchableOpacity>
          )}
        </View>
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
              onPress={() => setActiveSessionId(s.id)}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.isLocked ? '🔒 ' : ''}
                {s.name}
              </Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={styles.sessionTabAdd} onPress={() => setIsAddSessionModal(true)}>
            <Text style={styles.sessionTabAddText}>{t('addGroup')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 100 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
          <Text style={styles.sectionTitle}>{t('basicInfo')}</Text>
          <TouchableOpacity onPress={deleteActiveSession}>
            <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.radioGroup}>
          <TouchableOpacity
            style={[styles.radioBtn, activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => updateActiveSession({ importMode: true })}
          >
            <Text style={[styles.radioText, activeSession?.importMode && styles.radioTextActive]}>
              {t('importLeague')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.radioBtn, !activeSession?.importMode && styles.radioBtnActive]}
            onPress={() => updateActiveSession({ importMode: false, importedPlayers: null, seeds: {} })}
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
                style={[
                  styles.input,
                  {
                    flex: 0,
                    width: 40,
                    textAlign: 'center',
                    padding: 5,
                    minHeight: 35,
                    borderBottomWidth: 1,
                    backgroundColor: '#fff'
                  }
                ]}
                keyboardType="numeric"
                value={activeSession.rankStart}
                onChangeText={(v) => updateActiveSession({ rankStart: v.replace(/[^0-9]/g, '') })}
              />
              <Text> ~ </Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    flex: 0,
                    width: 40,
                    textAlign: 'center',
                    padding: 5,
                    minHeight: 35,
                    borderBottomWidth: 1,
                    backgroundColor: '#fff'
                  }
                ]}
                keyboardType="numeric"
                value={activeSession.rankEnd}
                onChangeText={(v) => updateActiveSession({ rankEnd: v.replace(/[^0-9]/g, '') })}
              />
              <Text style={{ marginLeft: 5 }}>{t('toRank')}</Text>
            </View>
            <TouchableOpacity
              style={{ backgroundColor: '#1A73E8', padding: 10, borderRadius: 5, alignItems: 'center' }}
              onPress={handleImportLeague}
            >
              <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('importBtn')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {activeSession?.importedPlayers && activeSession?.importMode ? (
          <View style={{ marginBottom: 15 }}>
            <Text style={styles.addingToClubHint}>
              {t('importedCount', { count: activeSession.importedPlayers.length })}
            </Text>
            <View style={[styles.tagWrap, { minHeight: 40 }]}>
              {activeSession.importedPlayers.map((p) => (
                <View key={`imp-${p}`} style={[styles.tag, { backgroundColor: '#fff' }]}>
                  <Text style={{ fontSize: 12 }}>{p}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {!activeSession?.importMode && (
          <>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('totalPlayers')}</Text>
              <TextInput
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={3}
                value={activeSession?.numPlayers || ''}
                onChangeText={(v) => updateActiveSession({ numPlayers: v.replace(/[^0-9]/g, '') })}
              />
            </View>
            <View style={styles.inputRowBox}>
              <Text style={{ flex: 1, alignSelf: 'center', fontSize: 15 }}>{t('prelimGroups')}</Text>
              <TextInput
                style={[styles.input, { flex: 0.5, textAlign: 'center' }]}
                keyboardType="numeric"
                maxLength={2}
                value={activeSession?.numGroups || ''}
                onChangeText={(v) => updateActiveSession({ numGroups: v.replace(/[^0-9]/g, '') })}
              />
            </View>
          </>
        )}

        <Text style={styles.infoText}>{t('autoByeInfo', { size: bracketSize, byes: numByes })}</Text>

        <Text style={[styles.sectionTitle, { marginTop: 20 }]}>{t('seedAssignment')}</Text>

        {(!activeSession?.importMode || !activeSession?.importedPlayers) && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 10, maxHeight: 50 }}
            contentContainerStyle={{ alignItems: 'center' }}
          >
            <TouchableOpacity
              style={[styles.clubTab, !selectedClub && styles.clubTabActive]}
              onPress={() => setSelectedClub(null)}
            >
              <Text style={[styles.clubTabText, !selectedClub && styles.clubTabTextActive]}>{t('all')}</Text>
            </TouchableOpacity>
            {clubs.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.clubTab, selectedClub === c && styles.clubTabActive]}
                onPress={() => setSelectedClub(c)}
              >
                <Text style={[styles.clubTabText, selectedClub === c && styles.clubTabTextActive]}>
                  {getDisplayClubName(c, t)}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        )}

        {parseInt(activeSession?.numPlayers, 10) <= 256 &&
          seedHints.map((hint, idx) => {
            const seedNum = idx + 1;
            const assignedPlayers = Object.values(activeSession?.seeds || {}).filter((p) => p !== 'UNSELECTED');

            let pool = [];
            if (activeSession?.importMode && activeSession?.importedPlayers) {
              pool = activeSession.importedPlayers.map((p) => ({ name: p, club: DEFAULT_CLUB_KEY }));
            } else {
              pool = globalPlayers;
            }

            const filteredObjs = pool.filter((p) => {
              if (activeSession?.seeds?.[seedNum] === p.name) return true;
              if (assignedPlayers.includes(p.name)) return false;
              if (!activeSession?.importMode && selectedClub && p.club !== selectedClub) return false;
              return true;
            });

            const availablePlayers = ['UNSELECTED', ...sortPlayers(filteredObjs).map((p) => p.name)];

            return (
              <View key={seedNum} style={styles.seedRow}>
                <Text style={styles.seedLabel}>
                  <Text style={{ color: '#1A73E8', fontWeight: 'bold' }}>[{hint}]</Text>{' '}
                  {t('seedSlot', { num: seedNum })}
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  {availablePlayers.map((p) => {
                    const isSelected = activeSession?.seeds?.[seedNum] === p;
                    return (
                      <TouchableOpacity
                        key={p}
                        onPress={() => updateActiveSession({ seeds: { ...activeSession.seeds, [seedNum]: p } })}
                        style={[styles.smallTag, isSelected && { backgroundColor: '#1A73E8' }]}
                      >
                        <Text style={{ color: isSelected ? '#fff' : '#333', fontSize: 13, fontWeight: '500' }}>
                          {p === 'UNSELECTED' ? t('unselected') : p}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            );
          })}
        <TouchableOpacity style={[styles.genBtn, { marginTop: 30 }]} onPress={startTournament}>
          <Text style={styles.genBtnText}>{t('genBracketBtn')}</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={isAddSessionModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={sessionNameInput}
              onChangeText={setSessionNameInput}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddSessionModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addNewSession}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 8. 토너먼트(본선) 편성 및 실시간 대진표 끝까지






// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판
// 주요 내용: 경기별 점수 입력 카드(LeagueMatchCard)  운영자 조 편성 뷰: 조 추가/삭제, 공용 DB에서 선수 선택, 연속 경기 최소화 및 공정 심판 배정 스케줄러(createMatches), 순위 기준 설정, 명단 템플릿 저장/불러오기  실시간 현황판 보드: 리그전 대진표 잠금 보호(toggleLeagueLock, isLeagueLocked), 교차 대진 현황판 표(renderGridBoard), 상세 순위표 및 동률 순위 수동 결정 모달(isTieBreakerModal), 전체 조 상위권 요약 모달(isSummaryModal), 현황판/순위표/모아찍기·개별 심판 기록지 이미지 저장



// ==========================================
// 🔄 리그전 매치 카드 & 실시간 보드 (리그전 대진표 잠금 보호 적용)
// ==========================================
const LeagueMatchCard = React.memo(({ matchInfo, idx, updateScore, isColorMode, canScore, isLocked }) => {
  const { t } = useContext(TranslationContext);
  const effectiveCanScore = canScore && !isLocked;
  const [localS1, setLocalS1] = useState(matchInfo.s1);
  const [localS2, setLocalS2] = useState(matchInfo.s2);

  const debounceTimerRef = useRef(null);
  const isTypingRef = useRef(false);
  const latestScoresRef = useRef({ s1: matchInfo.s1, s2: matchInfo.s2 });

  useEffect(() => {
    if (!isTypingRef.current) {
      setLocalS1(matchInfo.s1);
      setLocalS2(matchInfo.s2);
      latestScoresRef.current = { s1: matchInfo.s1, s2: matchInfo.s2 };
    }
  }, [matchInfo.s1, matchInfo.s2]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const scheduleDebouncedSave = (nextS1, nextS2) => {
    if (!effectiveCanScore) return;
    isTypingRef.current = true;
    latestScoresRef.current = { s1: nextS1, s2: nextS2 };
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      isTypingRef.current = false;
      updateScore(matchInfo.id, latestScoresRef.current.s1, latestScoresRef.current.s2);
    }, 450);
  };

  const handleBlur1 = () => {
    if (!effectiveCanScore) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    isTypingRef.current = false;
    let val1 = latestScoresRef.current.s1;
    let val2 = latestScoresRef.current.s2;
    if (val1 === '' && val2 !== '') {
      val1 = '0';
      setLocalS1('0');
      latestScoresRef.current.s1 = '0';
    }
    if (val1 !== matchInfo.s1 || val2 !== matchInfo.s2) {
      updateScore(matchInfo.id, val1, val2);
    }
  };

  const handleBlur2 = () => {
    if (!effectiveCanScore) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    isTypingRef.current = false;
    let val1 = latestScoresRef.current.s1;
    let val2 = latestScoresRef.current.s2;
    if (val2 === '' && val1 !== '') {
      val2 = '0';
      setLocalS2('0');
      latestScoresRef.current.s2 = '0';
    }
    if (val1 !== matchInfo.s1 || val2 !== matchInfo.s2) {
      updateScore(matchInfo.id, val1, val2);
    }
  };

  const adjustScore = (player, delta) => {
    if (!effectiveCanScore) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    isTypingRef.current = false;
    if (player === 1) {
      const current = parseInt(latestScoresRef.current.s1 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS1(next);
      latestScoresRef.current.s1 = next;
      updateScore(matchInfo.id, next, latestScoresRef.current.s2);
    } else {
      const current = parseInt(latestScoresRef.current.s2 || '0', 10);
      const next = Math.max(0, current + delta).toString();
      setLocalS2(next);
      latestScoresRef.current.s2 = next;
      updateScore(matchInfo.id, latestScoresRef.current.s1, next);
    }
  };

  return (
    <View style={[styles.leagueMatchCard, isLocked && styles.leagueMatchCardLocked]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <Text style={[styles.matchInfo, { marginBottom: 0 }]}>
          {t('matchNumber', { num: idx + 1, ref: matchInfo.referee })}
        </Text>
        {isLocked && <Text style={{ fontSize: 11, fontWeight: 'bold', color: '#B91C1C' }}>🔒 잠금 보호</Text>}
      </View>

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
            {effectiveCanScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(1, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !effectiveCanScore && {
                  borderBottomWidth: 0,
                  backgroundColor: isLocked ? '#FEF2F2' : '#f5f5f5',
                  borderRadius: 6,
                  paddingVertical: 4
                }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={effectiveCanScore}
              value={localS1}
              onChangeText={(v) => {
                if (!effectiveCanScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS1(cleaned);
                scheduleDebouncedSave(cleaned, latestScoresRef.current.s2);
              }}
              onBlur={handleBlur1}
            />
            {effectiveCanScore && (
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
            {effectiveCanScore && (
              <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(2, -1)}>
                <Text style={styles.scoreBtnText}>-</Text>
              </TouchableOpacity>
            )}
            <TextInput
              style={[
                styles.scoreInput,
                !effectiveCanScore && {
                  borderBottomWidth: 0,
                  backgroundColor: isLocked ? '#FEF2F2' : '#f5f5f5',
                  borderRadius: 6,
                  paddingVertical: 4
                }
              ]}
              keyboardType="numeric"
              maxLength={3}
              placeholder="0"
              placeholderTextColor="#ccc"
              editable={effectiveCanScore}
              value={localS2}
              onChangeText={(v) => {
                if (!effectiveCanScore) return;
                const cleaned = v.replace(/[^0-9]/g, '');
                setLocalS2(cleaned);
                scheduleDebouncedSave(latestScoresRef.current.s1, cleaned);
              }}
              onBlur={handleBlur2}
            />
            {effectiveCanScore && (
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
  const { user, userName, isAdmin, isScorer, canScore } = useContext(AuthContext);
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
  const [isMatchActive, setIsMatchActive] = useState(false);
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
  const isLeagueLocked = Boolean(activeSession?.isLocked);

  // 다른 운영자가 대진표를 생성하거나 초기화했을 때 실시간 연동
  useEffect(() => {
    if (!isAdmin) {
      setIsMatchActive(true);
    } else if (matches.length > 0 && !isMatchActive) {
      setIsMatchActive(true);
    } else if (matches.length === 0 && isMatchActive) {
      setIsMatchActive(false);
    }
  }, [activeSession?.id, matches.length, isAdmin]);

  // 리그전 대진표 잠금 보호 토글 (운영자·최고관리자 전용)
  const toggleLeagueLock = () => {
    if (!isAdmin || !activeSession) return;
    const willLock = !isLeagueLocked;
    const lockerName = (userName && userName.trim()) || user?.email || '관리자';

    const title = willLock ? '리그전 대진표 잠금 보호' : '리그전 대진표 잠금 해제';
    const desc = willLock
      ? `'${activeSession.name}' 리그전 대진표를 잠그면 조 편성 변경, 대진 초기화, 모든 예선 경기 점수 수정 및 동률 순위 변경이 차단됩니다. 진행하시겠습니까?`
      : `'${activeSession.name}' 리그전 대진표의 잠금을 해제하면 경기 점수 수정 및 조 편성 변경이 다시 허용됩니다. 해제하시겠습니까?`;

    const applyLeagueLockToggle = () => {
      const updated = sessions.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              isLocked: willLock,
              lockedAt: willLock ? new Date().toISOString() : null,
              lockedBy: willLock ? lockerName : null
            }
          : s
      );
      setSessions(updated);
      Alert.alert(
        willLock ? '리그 잠금 보호 완료' : '리그 잠금 해제됨',
        willLock
          ? `'${activeSession.name}' 예선 리그전 대진표가 잠금 보호 상태로 전환되었습니다.`
          : `'${activeSession.name}' 예선 리그전 대진표 잠금이 해제되었습니다.`
      );
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${desc}`)) applyLeagueLockToggle();
    } else {
      Alert.alert(title, desc, [
        { text: t('cancel'), style: 'cancel' },
        { text: willLock ? '리그 잠금 보호' : '잠금 해제', onPress: applyLeagueLockToggle }
      ]);
    }
  };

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
    if (isLeagueLocked) {
      Alert.alert('리그전 잠금 보호 중', '잠금 보호된 조에는 선수를 추가할 수 없습니다. 먼저 [리그 잠금 해제]를 실행하세요.');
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
    if (isLeagueLocked) {
      Alert.alert('리그전 잠금 보호 중', '잠금 보호된 조에서는 선수를 제외할 수 없습니다. 먼저 [리그 잠금 해제]를 실행하세요.');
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
    const newS = { id: Date.now().toString(), name: sName, players: [], matches: [], tieBreakers: {}, isLocked: false };
    const updated = [...sessions, newS];
    setSessions(updated);
    setActiveSessionId(newS.id);
    setIsAddSessionModal(false);
    setSessionNameInput('');
  };

  const deleteActiveSession = () => {
    if (!isAdmin) return;
    if (isLeagueLocked) {
      Alert.alert('리그전 잠금 보호 중', '잠금 보호 상태인 조는 삭제할 수 없습니다. 먼저 [리그 잠금 해제]를 실행하세요.');
      return;
    }
    if (sessions.length <= 1) {
      Alert.alert(t('error'), '최소 1개의 조는 있어야 합니다.');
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
    if (!isAdmin || isLeagueLocked) return;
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
      s.id === activeSession.id ? { ...s, matches: scheduleWithRefs, tieBreakers: {} } : s
    );
    setSessions(updated);
    setIsMatchActive(true);
  };

  const generateSchedule = () => {
    if (!isAdmin) return;
    if (isLeagueLocked) {
      Alert.alert('리그전 잠금 보호 중', '잠금 보호 상태에서는 대진표를 새로 생성할 수 없습니다.');
      return;
    }
    if (leaguePlayers.length < 3) {
      Alert.alert(t('notice'), t('minPlayersReq'));
      return;
    }
    if (leaguePlayers.length > 20) {
      Alert.alert(t('error'), t('leagueMaxError'));
      return;
    }
    if (matches.length > 0 && matches.some((m) => m.completed)) {
      if (Platform.OS === 'web') {
        if (window.confirm(`${t('matchWarningTitle')}\n${t('matchWarningDesc')}`)) createMatches();
      } else {
        Alert.alert(t('matchWarningTitle'), t('matchWarningDesc'), [
          { text: t('cancel'), style: 'cancel' },
          { text: t('apply'), style: 'destructive', onPress: () => createMatches() }
        ]);
      }
      return;
    }
    createMatches();
  };

  const resetMatches = () => {
    if (!isAdmin) return;
    if (isLeagueLocked) {
      Alert.alert(
        '리그전 잠금 보호 중',
        '리그전 대진표가 잠금 보호 상태이므로 초기화할 수 없습니다. 초기화가 필요하면 먼저 [리그 잠금 해제]를 실행하세요.'
      );
      return;
    }
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('resetAlertTitle')}\n${t('resetAlertDesc')}`)) {
        setSessions(
          sessions.map((s) => (s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {} } : s))
        );
      }
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertDesc'), [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('apply'),
          style: 'destructive',
          onPress: () => {
            setSessions(
              sessions.map((s) => (s.id === activeSession.id ? { ...s, players: [], matches: [], tieBreakers: {} } : s))
            );
          }
        }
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

  // 경기 점수 입력 및 수정 (최신 스냅샷 기준 해당 match.id만 원자적 병합 업데이트 — 잠금 시 차단)
  const updateScore = useCallback(
    (mId, s1, s2) => {
      if (!canScore || !activeSession || activeSession.isLocked) return;
      updateLeagueMatchScore(activeSession.id, mId, s1, s2);
    },
    [canScore, activeSession, updateLeagueMatchScore]
  );

  const updateTieBreaker = (playerName, priorityValue) => {
    if (!isAdmin || isLeagueLocked) return;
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
      list.sort((a, b) => a.orgIdx - b.orgIdx);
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
      .sort((a, b) => a.orgIdx - b.orgIdx)
      .map((m) => `${playerIndexMap[m.p1]}-${playerIndexMap[m.p2]}`)
      .join(', ');
  }, [matches, playerIndexMap]);

  const captureAndSaveImage = async (targetRef) => {
    try {
      if (!targetRef.current) return;
      Keyboard.dismiss();
      const localUri = await captureRef(targetRef, { format: 'png', quality: 0.8 });

      if (Platform.OS === 'web') {
        const link = document.createElement('a');
        link.href = localUri;
        link.download = `탁구대회_결과_${Date.now()}.png`;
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
      Alert.alert(t('error'), t('saveFailed'));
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

        const localUri = await captureRef(targetRef, { format: 'png', quality: 0.8 });

        if (Platform.OS === 'web') {
          const link = document.createElement('a');
          link.href = localUri;
          link.download = `기록지_${activeSession?.name}_${i + 1}경기_${m.p1}_vs_${m.p2}.png`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          await new Promise((res) => setTimeout(res, 300));
        } else {
          await MediaLibrary.saveToLibraryAsync(localUri);
        }
        successCount++;
      }

      if (Platform.OS !== 'web') {
        Alert.alert(t('saveSuccess'), `${successCount}개의 기록지가 앨범에 각각 저장되었습니다. 📸`);
      } else {
        Alert.alert(
          '알림',
          `${successCount}개의 기록지 다운로드가 시작되었습니다.\n(※ 브라우저 설정에 따라 '다중 다운로드 허용' 팝업이 뜰 수 있습니다)`
        );
      }
    } catch (error) {
      Alert.alert(t('error'), t('saveFailed'));
    }
  };

  const handlePrint = () => {
    Keyboard.dismiss();
    if (Platform.OS === 'web') {
      window.print();
    } else {
      Alert.alert('알림', 'PC 환경에서만 인쇄 기능이 지원됩니다.');
    }
  };

  const handleSaveProgress = () => {
    Keyboard.dismiss();
    Alert.alert(t('notice'), t('saveProgressMsg'));
  };

  const shareStandings = () => {
    if (leaguePlayers.length === 0) return;
    const mappedText = standings
      .map((s) => t('leagueRankLine', { rank: s.rank, name: s.name, win: s.win, lose: s.lose, pts: s.scoreSum }))
      .join('\n');
    const msg = t('leagueResultText', { groupName: activeSession?.name || '', text: mappedText });

    if (Platform.OS === 'web' && !navigator.share) {
      navigator.clipboard.writeText(msg);
      Alert.alert('알림', '결과가 클립보드에 복사되었습니다. (Ctrl+V로 붙여넣으세요)');
    } else {
      Share.share({ message: msg });
    }
  };

  const saveTemplate = () => {
    if (!isAdmin) return;
    if (leaguePlayers.length === 0) {
      Alert.alert(t('notice'), t('saveListEmpty'));
      return;
    }
    if (savedTemplates.length >= 10) {
      Alert.alert(t('warning'), t('saveListMax'));
      return;
    }
    const newTemplate = { id: Date.now().toString(), players: [...leaguePlayers] };
    setSavedTemplates([...savedTemplates, newTemplate]);
    Alert.alert(t('saveSuccess'), t('saveListSuccess'));
  };

  const loadTemplate = (players) => {
    if (!isAdmin) return;
    if (isLeagueLocked) {
      Alert.alert('리그전 잠금 보호 중', '잠금 보호 상태인 조에는 명단을 덮어쓸 수 없습니다.');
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
    Alert.alert(t('notice'), t('loadGroupSuccess'));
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
                <Text style={{ fontWeight: 'bold' }}>{t('matchOrder')}:</Text> {matchSequenceText}
              </Text>
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }, [leaguePlayers, matchMap, standings, t, isColorMode, matchSequenceText, activeSession?.name]);

  // 실시간 보드 화면 (운영자 경기 진행 중 OR 진행자 OR 일반 관전자)
  if ((isMatchActive && matches.length > 0) || !isAdmin) {
    return (
      <View style={styles.screenContainer}>
        <View style={styles.header}>
          {isAdmin ? (
            <TouchableOpacity
              onPress={() => {
                if (isLeagueLocked) {
                  Alert.alert(
                    '리그전 잠금 보호 중',
                    '리그전 대진표가 잠겨 있어 조 편성 화면으로 돌아갈 수 없습니다. 먼저 [리그 잠금 해제]를 실행하세요.'
                  );
                  return;
                }
                setIsMatchActive(false);
              }}
            >
              <Text style={[styles.backBtn, isLeagueLocked && { color: '#9CA3AF' }]}>{t('backToSetup')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity onPress={() => setScreen('Home')}>
              <Text style={styles.backBtn}>{t('backToMain')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.headerTitle}>
            {isLeagueLocked ? '🔒 ' : ''}
            {t('prelimBoard', { groupName: activeSession?.name || '' })}{' '}
            {isScorer ? '(진행자)' : !isAdmin ? '(관전)' : ''}
          </Text>
          {canScore && !isLeagueLocked ? (
            <TouchableOpacity onPress={handleSaveProgress}>
              <Text style={[styles.backBtn, { color: '#34A853' }]}>{t('saveProgress')}</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>

        {/* 상단 조 탭 (진행자·관전자도 모든 조 전환 가능) */}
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
                onPress={() => setActiveSessionId(s.id)}
              >
                <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                  {s.isLocked ? '🔒 ' : ''}
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsSummaryModal(true)}>
              <Text style={styles.summaryBtnText}>{t('summaryBtn')}</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>

        {/* 🔒 리그전 대진표 잠금 보호 배너 및 제어 버튼 */}
        {matches.length > 0 && (
          <View style={[styles.lockBanner, isLeagueLocked ? styles.lockBannerLocked : styles.lockBannerUnlocked]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text
                style={[
                  styles.lockBannerText,
                  { color: isLeagueLocked ? '#991B1B' : '#065F46' }
                ]}
              >
                {isLeagueLocked
                  ? `🔒 리그전 잠금 보호 중 (${activeSession?.lockedBy || '관리자'}) — 경기 점수 및 조 편성이 보호됩니다.`
                  : '🔓 리그전 입력 가능 — 예선 종료 후 잠금을 설정하면 순위와 점수가 보호됩니다.'}
              </Text>
            </View>
            {isAdmin && (
              <TouchableOpacity
                style={[
                  styles.lockToggleBtn,
                  isLeagueLocked ? styles.lockToggleBtnUnlock : styles.lockToggleBtnLock
                ]}
                onPress={toggleLeagueLock}
              >
                <Text style={styles.lockToggleBtnText}>
                  {isLeagueLocked ? '🔓 리그 잠금 해제' : '🔒 리그 잠금 보호'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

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
            <View style={{ paddingTop: 20 }}>
              {renderGridBoard}
              <View
                ref={standingsCaptureRef}
                collapsable={false}
                style={[styles.rankSection, { backgroundColor: '#fcfcfc' }]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.sectionTitle}>{t('detailedStandings')}</Text>
                  {isAdmin && hasTies && !isLeagueLocked && (
                    <TouchableOpacity style={styles.summaryBtn} onPress={() => setIsTieBreakerModal(true)}>
                      <Text style={styles.summaryBtnText}>🏆 동률 순위 결정</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {isAdmin && hasTies && !isLeagueLocked && (
                  <Text style={{ fontSize: 12, color: '#EA4335', marginBottom: 10 }}>
                    ※ 토너먼트 자동 연동을 위해 순위가 같은 그룹의 [내부 순위]를 정해주세요.
                  </Text>
                )}

                <View style={[styles.rankRow, { borderBottomWidth: 1, borderColor: '#aaa', paddingBottom: 5 }]}>
                  <Text style={{ width: 40, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('rank')}</Text>
                  <Text style={{ flex: 1, fontSize: 12, color: '#666', fontWeight: 'bold' }}>{t('name')}</Text>
                  <Text style={{ width: 60, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'center' }}>
                    {t('winLoss')}
                  </Text>
                  <Text style={{ width: 60, fontSize: 12, color: '#666', fontWeight: 'bold', textAlign: 'right' }}>
                    {t('totalPoints')}
                  </Text>
                </View>
                {standings.map((s, i) => {
                  const isTied =
                    (i > 0 && standings[i - 1].rank === s.rank) ||
                    (i < standings.length - 1 && standings[i + 1].rank === s.rank);
                  return (
                    <View key={`rank-${s.name}`} style={[styles.rankRow, isTied && { backgroundColor: '#FFF9C4' }]}>
                      <Text style={{ width: 40 }}>
                        {s.rank}{' '}
                        {isTied && <Text style={{ color: '#EA4335', fontSize: 10 }}>(내부 {s.internalRank})</Text>}
                      </Text>
                      <Text style={{ flex: 1, fontWeight: 'bold', color: getColorForPlayer(s.name, isColorMode) }}>
                        {s.name}
                      </Text>
                      <Text style={{ width: 60, textAlign: 'center' }}>
                        {t('winLossFormat', { win: s.win, lose: s.lose })}
                      </Text>
                      <Text style={{ width: 60, textAlign: 'right', color: '#1A73E8', fontWeight: 'bold' }}>
                        {s.scoreSum}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </View>

            <View style={{ paddingHorizontal: 15, marginTop: 10 }}>
              <View
                style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}
              >
                <Text style={styles.sectionTitle}>
                  {canScore && !isLeagueLocked ? t('scoreBoard') : t('spectatorScoreBoard')}
                </Text>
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
                    <Text style={[styles.sortBtnText, scoreSort === 'default' && { color: '#fff' }]}>
                      {t('sortDefault')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('name')}
                    style={[styles.sortBtn, scoreSort === 'name' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'name' && { color: '#fff' }]}>
                      {t('sortName')}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setScoreSort('class')}
                    style={[styles.sortBtn, scoreSort === 'class' && { backgroundColor: '#333' }]}
                  >
                    <Text style={[styles.sortBtnText, scoreSort === 'class' && { color: '#fff' }]}>
                      {t('sortClass')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            <View style={{ backgroundColor: '#fcfcfc', paddingVertical: 10 }}>
              {displayedMatches.map((m) => (
                <LeagueMatchCard
                  key={m.id}
                  matchInfo={m}
                  idx={m.orgIdx}
                  updateScore={updateScore}
                  isColorMode={isColorMode}
                  canScore={canScore}
                  isLocked={isLeagueLocked}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', paddingHorizontal: 15, marginTop: 20, marginBottom: 15 }}>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#FBBC04' }]} onPress={shareStandings}>
                <Text style={styles.actionBtn3Text}>📤 결과 공유</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn3, { backgroundColor: '#34A853', marginLeft: 8, marginRight: 8 }]}
                onPress={() => setIsLeagueSaveModal(true)}
              >
                <Text style={styles.actionBtn3Text}>⬇️ 이미지 저장</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.actionBtn3, { backgroundColor: '#5F6368' }]} onPress={handlePrint}>
                <Text style={styles.actionBtn3Text}>🖨️ 결과 인쇄</Text>
              </TouchableOpacity>
            </View>

            <View style={{ height: 400 }} />
          </ScrollView>
        )}

        {isAdmin && (
          <Modal visible={isTieBreakerModal} transparent animationType="slide">
            <View style={styles.modalBg}>
              <View style={[styles.modalBox, { height: '70%', padding: 25 }]}>
                <Text style={styles.sectionTitle}>🏆 동률 순위 수동 결정</Text>
                <Text style={{ fontSize: 12, color: '#666', marginBottom: 15 }}>
                  순위가 동일한 선수 그룹에 대해 토너먼트 진출 시 적용될 내부 순위(우선순위) 숫자를 지정해주세요. (낮은
                  숫자 우선)
                </Text>
                <ScrollView style={{ flex: 1 }}>
                  {(() => {
                    const tiedRanks = [
                      ...new Set(
                        standings
                          .filter(
                            (s, i, arr) =>
                              (i > 0 && s.rank === arr[i - 1].rank) ||
                              (i < arr.length - 1 && s.rank === arr[i + 1].rank)
                          )
                          .map((s) => s.rank)
                      )
                    ];
                    return tiedRanks.map((r) => {
                      const playersInRank = standings.filter((s) => s.rank === r);
                      return (
                        <View
                          key={`tie-r-${r}`}
                          style={{ marginBottom: 20, backgroundColor: '#f9f9f9', padding: 10, borderRadius: 8 }}
                        >
                          <Text style={{ fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                            공동 {r}위 그룹
                          </Text>
                          {playersInRank.map((p) => (
                            <View
                              key={`tie-p-${p.name}`}
                              style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}
                            >
                              <Text style={{ flex: 1, fontWeight: '500', color: '#333' }}>{p.name}</Text>
                              <Text style={{ fontSize: 12, marginRight: 10 }}>내부 순위:</Text>
                              <TextInput
                                style={{
                                  borderWidth: 1,
                                  borderColor: '#ccc',
                                  borderRadius: 5,
                                  width: 40,
                                  textAlign: 'center',
                                  padding: 5,
                                  backgroundColor: '#fff'
                                }}
                                keyboardType="numeric"
                                value={String(tieBreakers[p.name] || '')}
                                placeholder="0"
                                onChangeText={(v) => updateTieBreaker(p.name, v)}
                              />
                            </View>
                          ))}
                        </View>
                      );
                    });
                  })()}
                </ScrollView>
                <TouchableOpacity
                  style={[
                    styles.actionBtn,
                    { backgroundColor: '#1A73E8', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                  ]}
                  onPress={() => setIsTieBreakerModal(false)}
                >
                  <Text style={{ color: '#fff', fontWeight: 'bold' }}>확인 및 적용</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        <Modal visible={isLeagueSaveModal} transparent animationType="fade">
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

              <Text style={{ fontSize: 12, color: '#EA4335', marginTop: 15, textAlign: 'center' }}>
                ※ 모바일 웹 브라우저 캡처 시 화면이 잘릴 수 있습니다. 가급적 [결과 인쇄하기(PDF)]를 권장합니다.
              </Text>

              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, alignItems: 'center', marginTop: 15 }
                ]}
                onPress={() => setIsLeagueSaveModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        <Modal visible={isSummaryModal} transparent animationType="slide">
          <View style={styles.modalBg}>
            <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
              <View style={{ backgroundColor: '#1A73E8', padding: 20, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
                <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' }}>
                  {t('summaryTitle')}
                </Text>
              </View>

              <ScrollView style={{ flex: 1 }}>
                <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 20, backgroundColor: '#fff' }}>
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
                    const hasMatches = (s.matches || []).length > 0;

                    return (
                      <View
                        key={`sum-${s.id}`}
                        style={{
                          marginBottom: 25,
                          backgroundColor: '#f9f9f9',
                          borderRadius: 10,
                          padding: 15,
                          borderWidth: 1,
                          borderColor: '#eee'
                        }}
                      >
                        <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                          📌 {s.name} {s.isLocked ? '🔒' : ''}
                        </Text>
                        {!hasMatches ? (
                          <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                        ) : (
                          st.slice(0, 3).map((playerStat, i) => (
                            <View
                              key={`sum-p-${playerStat.name}`}
                              style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 5 }}
                            >
                              <Text
                                style={{
                                  width: 35,
                                  fontWeight: 'bold',
                                  color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548'
                                }}
                              >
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
                <TouchableOpacity
                  style={{
                    flex: 1,
                    padding: 15,
                    backgroundColor: '#f0f0f0',
                    alignItems: 'center',
                    borderBottomLeftRadius: 15
                  }}
                  onPress={() => setIsSummaryModal(false)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    padding: 15,
                    backgroundColor: '#1A73E8',
                    alignItems: 'center',
                    borderBottomRightRadius: 15
                  }}
                  onPress={() => captureAndSaveImage(summaryCaptureRef)}
                >
                  <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, opacity: 0.01, zIndex: -1 }}>
          <View ref={printableScorecardsRef} collapsable={false} style={{ width: 800, backgroundColor: '#fff', padding: 20 }}>
            <Text style={{ fontSize: 24, fontWeight: 'bold', textAlign: 'center', marginBottom: 30 }}>
              {t('matchScorecardTitle', { groupName: activeSession?.name })}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {displayedMatches.map((m, i) => (
                <View
                  key={`print-${m.id}`}
                  ref={(el) => (individualScorecardRefs.current[m.id] = el)}
                  collapsable={false}
                  style={{
                    width: '48%',
                    borderWidth: 2,
                    borderColor: '#000',
                    marginBottom: 20,
                    padding: 15,
                    borderRadius: 10,
                    backgroundColor: '#fff'
                  }}
                >
                  <Text
                    style={{
                      fontSize: 15,
                      fontWeight: 'bold',
                      textAlign: 'center',
                      marginBottom: 15,
                      color: '#1A73E8'
                    }}
                  >
                    [ {activeSession?.name} ]
                  </Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      borderBottomWidth: 1,
                      borderColor: '#ccc',
                      paddingBottom: 10,
                      marginBottom: 15
                    }}
                  >
                    <Text style={{ fontSize: 18, fontWeight: 'bold' }}>Match {i + 1}</Text>
                    <Text style={{ fontSize: 16 }}>{t('matchRefAndTable', { ref: m.referee || '         ' })}</Text>
                  </View>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-around',
                      alignItems: 'center',
                      marginBottom: 20
                    }}
                  >
                    <Text style={{ fontSize: 22, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                      {m.p1}
                    </Text>
                    <Text style={{ fontSize: 16, color: '#666', marginHorizontal: 10 }}>VS</Text>
                    <Text style={{ fontSize: 22, fontWeight: 'bold', flex: 1, textAlign: 'center', color: '#000' }}>
                      {m.p2}
                    </Text>
                  </View>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <View
                      key={`g-${g}`}
                      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}
                    >
                      <Text style={{ width: 60, fontSize: 16, fontWeight: '500', color: '#555' }}>
                        {t('gameNum', { num: g })}
                      </Text>
                      <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                      <Text style={{ marginHorizontal: 15, fontSize: 18 }}> : </Text>
                      <View style={{ width: 60, height: 35, borderWidth: 1, borderColor: '#aaa', borderRadius: 5 }} />
                    </View>
                  ))}
                  <View
                    style={{
                      borderTopWidth: 2,
                      borderColor: '#000',
                      paddingTop: 15,
                      marginTop: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Text style={{ fontWeight: 'bold', marginRight: 15, fontSize: 16 }}>{t('finalScore')}</Text>
                    <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                    <Text style={{ marginHorizontal: 10, fontSize: 18 }}>:</Text>
                    <View style={{ width: 50, height: 35, borderWidth: 3, borderColor: '#000', borderRadius: 5 }} />
                  </View>
                  <View style={{ marginTop: 15, alignItems: 'center' }}>
                    <Text style={{ fontWeight: 'bold', fontSize: 16 }}>{t('finalWinner')}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // 운영자 전용: 리그전 조 편성 화면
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
              onPress={() => setActiveSessionId(s.id)}
            >
              <Text style={[styles.sessionTabText, activeSession?.id === s.id && styles.sessionTabTextActive]}>
                {s.isLocked ? '🔒 ' : ''}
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

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 50 }} keyboardShouldPersistTaps="handled">
        <View style={styles.leagueSection}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
            <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>📌 [{activeSession?.name}] 명단 설정</Text>
            <TouchableOpacity onPress={deleteActiveSession}>
              <Text style={{ color: '#EA4335', fontSize: 12, fontWeight: 'bold' }}>{t('delGroup')}</Text>
            </TouchableOpacity>
          </View>

          <Text style={[styles.sectionTitle, { marginTop: 15 }]}>{t('loadFromDb')}</Text>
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
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ marginBottom: 15, paddingBottom: 5 }}
            keyboardShouldPersistTaps="handled"
          >
            {availablePlayers.length === 0 ? (
              <Text style={{ color: '#999', marginVertical: 10, marginHorizontal: 5 }}>{t('noAvailablePlayers')}</Text>
            ) : null}
            {availablePlayers.map((pName) => (
              <TouchableOpacity
                key={`avail-${pName}`}
                style={[styles.inactiveTag, { marginBottom: 0 }]}
                onPress={() => addPlayer(pName)}
              >
                <Text style={{ color: '#555' }}>{pName} +</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={[styles.sectionTitle, { marginTop: 10 }]}>
            {t('confirmedPlayers', { groupName: activeSession?.name || '', count: leaguePlayers.length })}
          </Text>
          <View style={[styles.tagWrap, { minHeight: 50, padding: 10, backgroundColor: '#f9f9f9', borderRadius: 8 }]}>
            {leaguePlayers.length === 0 ? <Text style={{ color: '#999' }}>{t('noSelectedPlayers')}</Text> : null}
            {leaguePlayers.map((p) => (
              <TouchableOpacity key={`selected-${p}`} style={styles.tag} onPress={() => removePlayer(p)}>
                <Text>{p} ✕</Text>
              </TouchableOpacity>
            ))}
          </View>

          {matches.length > 0 ? (
            <View style={{ flexDirection: 'row', marginTop: 20, gap: 10 }}>
              <TouchableOpacity
                style={[styles.genBtn, { flex: 1, backgroundColor: '#34A853' }]}
                onPress={() => setIsMatchActive(true)}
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

          <Text style={[styles.sectionTitle, { marginTop: 30 }]}>{t('rankingMethodTitle')}</Text>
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

          <View style={{ marginTop: 30, borderTopWidth: 1, borderColor: '#eee', paddingTop: 20 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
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
                    <TouchableOpacity style={styles.groupLoadBtn} onPress={() => loadTemplate(template.players)}>
                      <Text style={styles.groupActionText}>{t('load')}</Text>
                    </TouchableOpacity>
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

      <Modal visible={isAddSessionModal} transparent animationType="fade">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { padding: 30 }]}>
            <Text style={styles.sectionTitle}>{t('groupNameInputTitle')}</Text>
            <TextInput
              style={[styles.input, { flex: 0, width: '100%', marginBottom: 25, fontSize: 16 }]}
              placeholder={t('groupNamePlaceholder')}
              placeholderTextColor="#999"
              value={sessionNameInput}
              onChangeText={setSessionNameInput}
              maxLength={15}
            />
            <View style={{ flexDirection: 'row', gap: 15 }}>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#ccc', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={() => setIsAddSessionModal(false)}
              >
                <Text>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.actionBtn,
                  { backgroundColor: '#34A853', padding: 12, borderRadius: 8, flex: 1, alignItems: 'center' }
                ]}
                onPress={addNewSession}
              >
                <Text style={{ color: '#fff', fontWeight: 'bold' }}>{t('add')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={isSummaryModal} transparent animationType="slide">
        <View style={styles.modalBg}>
          <View style={[styles.modalBox, { height: '80%', padding: 0 }]}>
            <View style={{ backgroundColor: '#1A73E8', padding: 20, borderTopLeftRadius: 15, borderTopRightRadius: 15 }}>
              <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' }}>
                {t('summaryTitle')}
              </Text>
            </View>

            <ScrollView style={{ flex: 1 }}>
              <View ref={summaryCaptureRef} collapsable={false} style={{ padding: 20, backgroundColor: '#fff' }}>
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
                  const hasMatches = (s.matches || []).length > 0;

                  return (
                    <View
                      key={`sum-${s.id}`}
                      style={{
                        marginBottom: 25,
                        backgroundColor: '#f9f9f9',
                        borderRadius: 10,
                        padding: 15,
                        borderWidth: 1,
                        borderColor: '#eee'
                      }}
                    >
                      <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#1A73E8', marginBottom: 10 }}>
                        📌 {s.name} {s.isLocked ? '🔒' : ''}
                      </Text>
                      {!hasMatches ? (
                        <Text style={{ color: '#999', fontSize: 13 }}>{t('noDataGroup')}</Text>
                      ) : (
                        st.slice(0, 3).map((playerStat, i) => (
                          <View
                            key={`sum-p-${playerStat.name}`}
                            style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 5 }}
                          >
                            <Text
                              style={{
                                width: 35,
                                fontWeight: 'bold',
                                color: i === 0 ? '#FBC02D' : i === 1 ? '#9E9E9E' : '#795548'
                              }}
                            >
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
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#f0f0f0',
                  alignItems: 'center',
                  borderBottomLeftRadius: 15
                }}
                onPress={() => setIsSummaryModal(false)}
              >
                <Text style={{ fontWeight: 'bold', color: '#555' }}>{t('cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{
                  flex: 1,
                  padding: 15,
                  backgroundColor: '#1A73E8',
                  alignItems: 'center',
                  borderBottomRightRadius: 15
                }}
                onPress={() => captureAndSaveImage(summaryCaptureRef)}
              >
                <Text style={{ fontWeight: 'bold', color: '#fff' }}>{t('saveImage')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// Part 9. 리그전(조별 예선) 편성 및 실시간 현황판 끝까지






// Part 10. 전체 UI 스타일시트
// Part 10. 전체 UI 스타일시트
// 주요 내용: 앱 전반의 레이아웃, 버튼, 입력창, 모달, 대진표 트리, 리그전 그리드 표, 대진표 잠금·영구보존 배너 스타일 정의.


// ==========================================
// 🎨 스타일 시트
// ==========================================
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
  backBtn: { fontSize: 14, color: '#1A73E8', fontWeight: 'bold' },
  headerTitle: { fontSize: 18, fontWeight: 'bold', color: '#333' },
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
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  langSwitchText: { fontSize: 13, fontWeight: 'bold', color: '#333' },
  mainLogo: { fontSize: 60, marginBottom: 10 },
  mainTitle: { fontSize: 26, fontWeight: 'bold', marginBottom: 40, color: '#333' },
  menuBtn: { width: '100%', backgroundColor: '#34A853', padding: 20, borderRadius: 15, marginBottom: 15, elevation: 3 },
  menuBtnText: { color: '#fff', fontSize: 18, fontWeight: 'bold', textAlign: 'center' },
  manualMenuBtn: {
    width: '100%',
    backgroundColor: '#f8f9fa',
    padding: 15,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#ddd',
    elevation: 1
  },
  manualMenuBtnText: { color: '#555', fontSize: 16, fontWeight: 'bold', textAlign: 'center' },
  manualContent: { padding: 20, paddingBottom: 50 },
  manualSection: { marginBottom: 30 },
  manualSectionTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 15,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    paddingBottom: 5
  },
  manualBox: { backgroundColor: '#fff', padding: 15, borderRadius: 10, borderWidth: 1, borderColor: '#eee', elevation: 1 },
  manualText: { fontSize: 14, color: '#444', lineHeight: 22, marginBottom: 8 },
  boldText: { fontWeight: 'bold', color: '#222' },
  fieldLabel: { fontSize: 13, fontWeight: 'bold', color: '#333', marginBottom: 6, marginLeft: 2 },
  inputRow: { flexDirection: 'row', marginBottom: 10 },
  inputRowBox: { flexDirection: 'row', marginBottom: 10, backgroundColor: '#f5f5f5', padding: 10, borderRadius: 8 },
  input: {
    flex: 1,
    borderBottomWidth: 2,
    borderColor: '#1A73E8',
    marginRight: 10,
    padding: 8,
    fontSize: 15,
    color: '#333',
    minHeight: 45
  },
  addBtn: { backgroundColor: '#1A73E8', paddingHorizontal: 15, justifyContent: 'center', borderRadius: 8 },
  addBtnText: { color: '#fff', fontWeight: 'bold' },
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
  radioText: { fontSize: 14, color: '#555', fontWeight: 'bold' },
  radioTextActive: { color: '#1A73E8' },
  seedRow: { marginBottom: 15, paddingBottom: 10, borderBottomWidth: 1, borderColor: '#eee' },
  seedLabel: { fontSize: 14, marginBottom: 8, color: '#333' },
  smallTag: {
    backgroundColor: '#f0f0f0',
    padding: 10,
    borderRadius: 20,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#ddd'
  },
  genBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 8, alignItems: 'center', elevation: 2 },
  genBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  modalBg: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  modalBox: { width: '90%', maxWidth: 460, backgroundColor: '#fff', padding: 25, borderRadius: 15, alignItems: 'stretch' },
  textArea: {
    width: '100%',
    height: 200,
    backgroundColor: '#f9f9f9',
    padding: 10,
    borderRadius: 8,
    textAlignVertical: 'top',
    borderWidth: 1,
    borderColor: '#eee',
    color: '#333'
  },
  winnerBtn: { backgroundColor: '#1A73E8', padding: 15, borderRadius: 10, width: '45%', alignItems: 'center' },
  winnerBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  bracketBoard: { backgroundColor: '#ffffff', minHeight: 700, padding: 10, alignSelf: 'flex-start' },
  roundColumn: { width: 140, marginRight: 35, alignItems: 'center' },
  roundTitle: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#1A73E8',
    marginBottom: 20,
    backgroundColor: '#eef2f6',
    paddingHorizontal: 15,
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
  treeMatchCardLocked: {
    backgroundColor: '#FFFDFD',
    borderColor: '#FCA5A5'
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
  leagueMatchCardLocked: {
    backgroundColor: '#FFFDFD',
    borderColor: '#FECACA'
  },
  matchInfo: { fontSize: 12, color: '#1A73E8', marginBottom: 10 },
  scoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
  clubTabBar: {
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#eee',
    maxHeight: 55,
    minHeight: 50,
    flexGrow: 0,
    paddingVertical: 8
  },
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
    marginBottom: 15,
    backgroundColor: '#EAF3DE',
    padding: 10,
    borderRadius: 8,
    textAlign: 'center'
  },
  exportListItem: { paddingVertical: 15, borderBottomWidth: 1, borderColor: '#eee' },
  exportListText: { fontSize: 16, color: '#333', fontWeight: '500' },
  sortBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 15, borderWidth: 1, borderColor: '#ddd', marginLeft: 5 },
  sortBtnText: { fontSize: 11, color: '#555', fontWeight: 'bold' },
  playerListItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#eee'
  },
  playerListName: { fontSize: 16, fontWeight: 'bold', color: '#333' },
  playerListSub: { fontSize: 12, color: '#666', marginTop: 4 },
  playerItemActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  playerEditBtn: { padding: 10, backgroundColor: '#E8F0FE', borderRadius: 8 },
  playerDeleteBtn: { padding: 10, backgroundColor: '#fdeeea', borderRadius: 8 },
  sessionTabContainer: { backgroundColor: '#fff', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#ddd' },
  sessionTab: {
    paddingVertical: 8,
    paddingHorizontal: 20,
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
    paddingHorizontal: 15,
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
    paddingHorizontal: 15,
    borderRadius: 20,
    backgroundColor: '#FBE9E7',
    borderWidth: 1,
    borderColor: '#FF7043',
    marginLeft: 15,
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
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.5
  },
  actionBtn3Text: { color: '#fff', fontWeight: 'bold', fontSize: 13 },

  // 파트 2: 선수 관리 DB 실시간 검색창 스타일
  searchBoxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
    marginBottom: 4
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: 14,
    color: '#333'
  },
  searchClearBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#f3f4f6',
    borderWidth: 1,
    borderColor: '#d1d5db',
    justifyContent: 'center',
    alignItems: 'center'
  },
  searchClearBtnText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#555'
  },

  // 파트 4: 모바일 상단 권한 및 액션 바 (자동 줄바꿈 및 말줄임 지원)
  topAuthHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    width: '100%',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderColor: '#ddd',
    backgroundColor: '#fff'
  },
  adminInfoBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '100%',
    flexShrink: 1,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 9999,
    borderWidth: 1,
    overflow: 'hidden'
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
    borderRadius: 9999,
    backgroundColor: '#f0f0f0',
    borderWidth: 1,
    borderColor: '#ddd'
  },

  // 대진표 잠금 보호 및 영구 보존 배너·버튼 스타일
  dashboardLockSummaryPill: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    marginBottom: 22
  },
  dashboardLockSummaryText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#991B1B',
    textAlign: 'center'
  },
  lockBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderBottomWidth: 1
  },
  lockBannerLocked: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA'
  },
  lockBannerUnlocked: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0'
  },
  lockBannerText: {
    fontSize: 12,
    fontWeight: 'bold',
    lineHeight: 17
  },
  lockToggleBtn: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0
  },
  lockToggleBtnLock: {
    backgroundColor: '#B91C1C'
  },
  lockToggleBtnUnlock: {
    backgroundColor: '#047857'
  },
  lockToggleBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 'bold'
  }
});

// Part 10. 전체 UI 스타일시트 끝까지