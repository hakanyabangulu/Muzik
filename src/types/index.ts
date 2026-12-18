export const LEVELS = ["A1", "A2", "B1", "B2", "C1"] as const;
export type Level = (typeof LEVELS)[number];

export const SONG_LANGUAGE_IDS = ["en", "tr", "es", "fr", "de", "it", "ko", "ja", "fa"] as const;
export type SongLanguage = (typeof SONG_LANGUAGE_IDS)[number];
export type LanguageFilter = SongLanguage | "all";

export type SongSource = "catalog" | "youtube";

export type Song = {
  id: string;
  title: string;
  artist: string;
  level: Level;
  file: string;
  duration: number;
  youtubeId?: string;
  source?: SongSource;
  thumbnail?: string;
  language?: SongLanguage;
};

export type LyricLine = {
  time: number;
  text: string;
};

export type VocabularyCard = {
  word: string;
  meaningTr: string;
  example: string;
  level: Level;
};

export type GrammarAnalysis = {
  line: string;
  explanation: string;
  grammarPoint: string;
};

export type QuizQuestion = {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
};

export type LessonData = {
  vocabulary: VocabularyCard[];
  grammar: GrammarAnalysis[];
  quiz: QuizQuestion[];
};
