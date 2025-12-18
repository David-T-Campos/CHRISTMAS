
import React, { createContext, useContext, useState, ReactNode } from 'react';

type Language = 'en' | 'pt';

interface LanguageContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
}

const translations: Record<string, Record<Language, string>> = {
  // App Shell
  appTitle: { en: "North Pole Command", pt: "Comando do Polo Norte" },
  appSubtitle: { en: "Orchestration Dashboard • Christmas Eve 2025", pt: "Painel de Orquestração • Véspera de Natal 2025" },
  footerDesign: { en: "DESIGNED FOR THE ORCHESTRATOR", pt: "CONCEBIDO PARA O ORQUESTRADOR" },
  footerCopy: { en: "© 2025 North Pole Systems Inc.", pt: "© 2025 Sistemas do Polo Norte Lda." },

  // Bilingual Announcer
  royalVoice: { en: "Royal Voice", pt: "Voz Real" },
  tts: { en: "Text-to-Speech", pt: "Texto-para-Fala" },
  liveBroadcast: { en: "Live Broadcast", pt: "Transmissão Direta" },
  p2p: { en: "Local Network P2P", pt: "Rede Local P2P" },
  assistantMode: { en: "Assistant Mode", pt: "Modo Assistente" },
  aiVoice: { en: "AI Voice", pt: "Voz IA" },
  liveFeed: { en: "Live Feed", pt: "Direto" },
  broadcast: { en: "Broadcast", pt: "Transmitir" },
  listen: { en: "Listen", pt: "Ouvir" },
  stationId: { en: "Station ID", pt: "ID da Estação" },
  goLive: { en: "Go Live", pt: "Entrar" },
  tuneIn: { en: "Tune In", pt: "Sintonizar" },
  connecting: { en: "CONNECTING", pt: "A LIGAR" },
  onAir: { en: "ON AIR", pt: "NO AR" },
  muted: { en: "MUTED", pt: "MUTADO" },
  muteMic: { en: "Mute Mic", pt: "Mutar Mic" },
  unmuteMic: { en: "Unmute Mic", pt: "Desmutar Mic" },
  cutting: { en: "CUTTING", pt: "A CORTAR" },
  headphoneBoost: { en: "Headphone Boost", pt: "Amplificação Auscultadores" },
  localTranscript: { en: "Local Transcript", pt: "Transcrição Local" },
  speakClearly: { en: "Speak clearly into the microphone...", pt: "Fale claramente para o microfone..." },
  enterAnnouncement: { en: "Enter announcement for staff...", pt: "Introduza o anúncio para a equipa..." },
  startDictation: { en: "Start Dictation", pt: "Iniciar Ditado" },
  stopDictation: { en: "Stop Dictation", pt: "Parar Ditado" },
  clearText: { en: "Clear text", pt: "Limpar texto" },
  listening: { en: "Listening...", pt: "A Escutar..." },
  translateAnnounce: { en: "Translate & Announce", pt: "Traduzir e Anunciar" },
  syncing: { en: "Syncing Channels...", pt: "A Sincronizar Canais..." },
  listeningPeers: { en: "Listening", pt: "A Ouvir" },
  hqNotFound: { en: "HQ not found", pt: "QG não encontrado" },
  stationOffline: { en: "Station Offline", pt: "Estação Offline" },
  micAccessDenied: { en: "Mic Access Denied", pt: "Acesso Mic Negado" },
  initializingStation: { en: "Initializing Station...", pt: "A Inicializar Estação..." },
  readyForListeners: { en: "Ready for listeners", pt: "Pronto para ouvintes" },
  connectionError: { en: "Connection Error", pt: "Erro de Ligação" },
  micDenied: { en: "Mic Access Denied", pt: "Acesso ao Mic Negado" },
  enterStationId: { en: "Enter Station ID", pt: "Inserir ID da Estação" },
  connectingToHq: { en: "Connecting to HQ...", pt: "A Ligar ao QG..." },
  handshakeSuccess: { en: "Handshake Successful. Waiting for Stream...", pt: "Handshake com Sucesso. A Aguardar Stream..." },
  streamReceived: { en: "Stream Received!", pt: "Stream Recebido!" },
  stationOfflineOrIdIncorrect: { en: "Station Offline or ID Incorrect", pt: "Estação Offline ou ID Incorreto" },
  connectionFailed: { en: "Connection Failed", pt: "Falha na Ligação" },
  newListener: { en: "New listener", pt: "Novo ouvinte" },
  enterName: { en: "Enter Name", pt: "Inserir Nome" },
  yourName: { en: "Your Name", pt: "O Seu Nome" },
  connectedTeam: { en: "Connected Team", pt: "Equipa Ligada" },
  broadcastingToAll: { en: "Broadcasting to ALL", pt: "A Transmitir para TODOS" },
  selectTarget: { en: "Select Target", pt: "Selecionar Alvo" },
  nobodyListening: { en: "Nobody listening yet...", pt: "Ninguém a ouvir ainda..." },
  privateChannel: { en: "Private Channel", pt: "Canal Privado" },

  // Event Tracker
  runOfShow: { en: "Run of Show", pt: "Alinhamento" },
  timelineControl: { en: "Timeline Control", pt: "Controlo da Cronologia" },
  nowPlaying: { en: "Now Playing", pt: "A Decorrer" },
  upNext: { en: "Up Next", pt: "A Seguir" },
  back: { en: "Back", pt: "Voltar" },
  advance: { en: "Advance", pt: "Avançar" },
  guestVibe: { en: "Guest Vibe Check", pt: "Estado de Espírito" },
  monitorFeeds: { en: "*Monitor via Kitchen & Living Room feeds", pt: "*Monitorizar via feeds da Cozinha e Sala" },
  addEvent: { en: "Add Event", pt: "Adicionar Evento" },
  noEvents: { en: "No Events", pt: "Sem Eventos" },
  newEvent: { en: "New Event", pt: "Novo Evento" },
  endOfShow: { en: "End of Show", pt: "Fim do Espetáculo" },

  // Provisions / Orchestrator
  orchestratorProvisions: { en: "Orchestrator Provisions", pt: "Provisões do Orquestrador" },
  orchestratorAccess: { en: "Orchestrator Access", pt: "Acesso de Orquestrador" },
  reviewProvisions: { en: "Review Provisions", pt: "Rever Provisões" },
  access: { en: "Access", pt: "Aceder" },
  pendingProvisions: { en: "Pending Provisions", pt: "Provisões Pendentes" },
  countdownRequests: { en: "Countdown Requests", pt: "Pedidos de Contagem" },
  noPendingRequests: { en: "No pending requests.", pt: "Sem pedidos pendentes." },
  scheduleUpdateRequest: { en: "Schedule Update Request", pt: "Pedido de Atualização de Horário" },
  approve: { en: "Approve", pt: "Aprovar" },
  reject: { en: "Reject", pt: "Rejeitar" },
  decline: { en: "Decline", pt: "Recusar" },
  target: { en: "Target", pt: "Alvo" },
  requested: { en: "Requested", pt: "Pedido" },
  justNow: { en: "Just now", pt: "Agora mesmo" },
  directOverride: { en: "Direct Override", pt: "Substituição Direta" },
  editChanges: { en: "Edit Changes", pt: "Editar Alterações" },
  saveAndApprove: { en: "Save & Approve", pt: "Guardar e Aprovar" },
  cancel: { en: "Cancel", pt: "Cancelar" },
  password: { en: "Password", pt: "Palavra-passe" },
  exit: { en: "Exit", pt: "Sair" },

  // Energy Levels
  Sleepy: { en: "Sleepy", pt: "Sonolento" },
  Calm: { en: "Calm", pt: "Calmo" },
  Happy: { en: "Happy", pt: "Feliz" },
  Excited: { en: "Excited", pt: "Entusiasmado" },
  Chaotic: { en: "Chaotic", pt: "Caótico" },

  // Santa Countdown
  santaArrival: { en: "Santa's Arrival", pt: "Chegada do Pai Natal" },
  santasEntrance: { en: "Santa is Here!", pt: "O Pai Natal Chegou!" },
  grandEntrance: { en: "The Grand Entrance", pt: "A Grande Entrada" },
  goGoGo: { en: "Go! Go! Go!", pt: "Vamos! Vamos!" },
  setExactTime: { en: "Set Exact Time", pt: "Definir Hora Exata" },
  hour: { en: "Hour", pt: "Hora" },
  min: { en: "Min", pt: "Min" },
  am: { en: "AM", pt: "AM" },
  pm: { en: "PM", pt: "PM" },
  startCountdown: { en: "Start Countdown", pt: "Iniciar Contagem" },
  hoHoHo: { en: "HO HO HO!", pt: "HO HO HO!" },
  itsShowtime: { en: "It's Showtime", pt: "É Hora do Espetáculo" },
  hours: { en: "Hours", pt: "Horas" },
  minutes: { en: "Minutes", pt: "Minutos" },
  seconds: { en: "Seconds", pt: "Segundos" },
  tMinusTo: { en: "T-Minus to", pt: "T-Menos para" },
  stopAlarm: { en: "Stop Alarm & Reset", pt: "Parar Alarme e Reiniciar" },

  // Hierarchy Terminal
  securityTerminal: { en: "Hierarchy Enforcement", pt: "Reforço Hierárquico" },
  hierarchyEnforcement: { en: "Clearance Terminal", pt: "Terminal de Acesso" },
  enterBadgeOrName: { en: "SCAN BADGE OR ENTER NAME", pt: "SCAN DE CARTÃO OU NOME" },
  readyToScan: { en: "READY TO SCAN", pt: "PRONTO A SCANEAR" },
  identifying: { en: "IDENTIFYING...", pt: "A IDENTIFICAR..." },
  accessGranted: { en: "ACCESS GRANTED", pt: "ACESSO PERMITIDO" },
  accessDenied: { en: "ACCESS DENIED", pt: "ACESSO NEGADO" },
  unknownSubject: { en: "UNKNOWN SUBJECT", pt: "SUJEITO DESCONHECIDO" },
  notes: { en: "SECURITY NOTES", pt: "NOTAS DE SEGURANÇA" },
  
  // Hierarchy Notes
  notesDavid: { en: 'Supreme Authority. The Orchestrator.', pt: 'Autoridade Suprema. O Orquestrador.' },
  notesDiana: { en: 'Executive Assistant to David & Actress.', pt: 'Assistente Executiva do David & Atriz.' },
  notesCarolina: { en: 'Actor & Assistant (Shared).', pt: 'Atriz & Assistente (Partilhado).' },
  notesVeraDaniel: { en: 'Logistics, Setup & Catering.', pt: 'Logística, Montagem & Catering.' },
  notesVisitor: { en: 'Standard Visitor Clearance.', pt: 'Autorização Padrão de Visitante.' },

  // New Levels
  LEVEL_5: { en: "LEVEL 5: SUPREME PRIORITY", pt: "NÍVEL 5: PRIORIDADE SUPREMA" },
  LEVEL_4: { en: "LEVEL 4: EXECUTIVE ASSISTANT", pt: "NÍVEL 4: ASSISTENTE EXECUTIVO" },
  LEVEL_3: { en: "LEVEL 3: ACTOR & ASSISTANT", pt: "NÍVEL 3: ATOR E ASSISTENTE" },
  LEVEL_2: { en: "LEVEL 2: STAFF & LOGISTICS", pt: "NÍVEL 2: STAFF E LOGÍSTICA" },
  LEVEL_1: { en: "LEVEL 1: VISITOR (STANDARD)", pt: "NÍVEL 1: VISITANTE (PADRÃO)" },

  // Camera Monitor
  cameraMonitor: { en: "Elf Eyes Network", pt: "Rede Olhos de Elfo" },
  elfEyes: { en: "Secure North Pole Feeds", pt: "Feeds Seguros do Polo Norte" },
  selectRole: { en: "Initialize System", pt: "Inicializar Sistema" },
  camera: { en: "Scout Elf", pt: "Elfo Batedor" },
  cameraDesc: { en: "Use this device as a roving camera", pt: "Use este dispositivo como câmara móvel" },
  viewer: { en: "Mission Control", pt: "Controlo de Missão" },
  viewerDesc: { en: "Monitor incoming feeds", pt: "Monitorizar feeds recebidos" },
  startFeed: { en: "Start Feed", pt: "Iniciar Feed" },
  feedId: { en: "Sleigh Code", pt: "Código do Trenó" },
  recording: { en: "LIVE SIGNAL", pt: "SINAL VIVO" },
  addCamera: { en: "Connect Scout", pt: "Ligar Batedor" },
  enterFeedId: { en: "Enter Sleigh Code", pt: "Inserir Código" },
  connect: { en: "Link Feed", pt: "Ligar Feed" },
  activeFeeds: { en: "Active Feeds", pt: "Feeds Ativos" },
  noFeeds: { en: "Waiting for signal...", pt: "A aguardar sinal..." },
  noFeedsDesc: { en: "Enter a Sleigh Code to connect a Scout Elf", pt: "Insira um Código do Trenó para ligar um Elfo" },
  exitFeed: { en: "Abort Feed", pt: "Abortar Feed" },
  mute: { en: "Silence", pt: "Silêncio" },
  unmute: { en: "Audio On", pt: "Ligar Áudio" },
  stop: { en: "Stop", pt: "Parar" },
  expand: { en: "Inspect", pt: "Inspecionar" },
  close: { en: "Close", pt: "Fechar" },
  searching: { en: "Searching...", pt: "A Procurar..." },
  targetOffline: { en: "Target Offline", pt: "Alvo Offline" },
  connected: { en: "Connected!", pt: "Ligado!" },
  stealthMode: { en: "Stealth Mode", pt: "Modo Furtivo" },
  systemActive: { en: "SYSTEM ACTIVE", pt: "SISTEMA ATIVO" },
  tapToWake: { en: "Double tap to wake", pt: "Duplo toque para acordar" },

  // Audience Signals
  audienceSignals: { en: "Audience Signals", pt: "Sinais da Audiência" },
  crowdCoordSystem: { en: "Crowd Coordination System", pt: "Sistema de Coordenação de Público" },
  spotterMode: { en: "Spotter Mode", pt: "Modo Observador" },
  spotterDesc: { en: "For audience members to signal timing.", pt: "Para membros da audiência sinalizarem timing." },
  controlMode: { en: "Control Mode", pt: "Modo Controlo" },
  controlDesc: { en: "Monitor incoming timing signals.", pt: "Monitorizar sinais de timing recebidos." },
  signalControl: { en: "Signal Control", pt: "Controlo de Sinais" },
  waitingForSignal: { en: "Monitoring Frequency...", pt: "A Monitorizar Frequência..." },
  incomingSignal: { en: "INCOMING SIGNAL", pt: "SINAL RECEBIDO" },
  authorizeProgress: { en: "Audience reports readiness for next event sequence.", pt: "Audiência reporta prontidão para o próximo evento." },
  notifyControl: { en: "NOTIFY CONTROL", pt: "NOTIFICAR CONTROLO" },
  signalSent: { en: "SIGNAL SENT", pt: "SINAL ENVIADO" },
  notifyDesc: { en: "Press to signal that the audience is ready for the next event.", pt: "Pressione para sinalizar que a audiência está pronta." },
  signalAccepted: { en: "SIGNAL ACCEPTED", pt: "SINAL ACEITE" },
  signalAcceptedDesc: { en: "Moving to next event.", pt: "A avançar para o próximo evento." },
  signalRejected: { en: "SIGNAL REJECTED", pt: "SINAL REJEITADO" },
  movingToNext: { en: "Moving to next event.", pt: "A avançar para o próximo evento." },
  holdPosition: { en: "Control declined. Hold position.", pt: "Controlo recusou. Manter posição." }
};

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [language, setLanguage] = useState<Language>('en');

  const t = (key: string): string => {
    return translations[key]?.[language] || key;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
};
