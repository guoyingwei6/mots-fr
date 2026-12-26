export interface PhonicsExample {
  word: string;
  ipa: string;
  zh: string;
  slug: string;
  audioUrl: string;
}

export interface PhonicsRule {
  pattern: string;
  sound: string;
  note: string;
  examples: [PhonicsExample, PhonicsExample];
}

export interface PhonicsGroup {
  id: string;
  title: string;
  summary: string;
  rules: PhonicsRule[];
}

export const PHONICS_GROUPS: PhonicsGroup[] = [
  {
    id: "careful",
    title: "词尾辅音与 CaReFuL 口诀",
    summary:
      "多数法语词尾辅音不发音，只有 C、R、F、L 结尾时通常读出；词尾 e 也多半静音。",
    rules: [
      {
        pattern: "一般词尾 t / s / d / p",
        sound: "静音",
        note: "直接收在前面的元音上，不读末尾辅音。",
        examples: [
          {
            word: "petit",
            ipa: "/pə.ti/",
            zh: "小的",
            slug: "fr-petit",
            audioUrl: "/media/audio/word/g_petit.mp3",
          },
          {
            word: "beaucoup",
            ipa: "/bo.ku/",
            zh: "很多",
            slug: "fr-beaucoup",
            audioUrl: "/media/audio/word/g_beaucoup.mp3",
          },
        ],
      },
      {
        pattern: "词尾 c / r / f / l",
        sound: "通常发音",
        note: "记成英语词 CaReFuL，这四个词尾辅音多半清晰读出。",
        examples: [
          {
            word: "bonjour",
            ipa: "/bɔ̃.ʒuʁ/",
            zh: "你好",
            slug: "fr-bonjour",
            audioUrl: "/media/audio/word/g_bonjour.mp3",
          },
          {
            word: "merci",
            ipa: "/mɛʁ.si/",
            zh: "谢谢",
            slug: "fr-merci",
            audioUrl: "/media/audio/word/g_merci.mp3",
          },
        ],
      },
    ],
  },
  {
    id: "combos",
    title: "高频字母组合与鼻元音",
    summary: "看到固定字母组合时整体拼读，无需逐个字母念出。",
    rules: [
      {
        pattern: "ou / oi",
        sound: "/u/ 与 /wa/",
        note: "ou 读类似中文「乌」；oi 固定滑读成「瓦」。",
        examples: [
          {
            word: "bonjour",
            ipa: "/bɔ̃.ʒuʁ/",
            zh: "你好",
            slug: "fr-bonjour",
            audioUrl: "/media/audio/word/g_bonjour.mp3",
          },
          {
            word: "bonsoir",
            ipa: "/bɔ̃.swaʁ/",
            zh: "晚上好",
            slug: "fr-bonsoir",
            audioUrl: "/media/audio/word/g_bonsoir.mp3",
          },
        ],
      },
      {
        pattern: "eau / au",
        sound: "/o/",
        note: "无论几个字母，整组都只发圆唇的 /o/。",
        examples: [
          {
            word: "eau",
            ipa: "/o/",
            zh: "水",
            slug: "fr-eau",
            audioUrl: "/media/audio/word/g2_eau.mp3",
          },
          {
            word: "beaucoup",
            ipa: "/bo.ku/",
            zh: "很多",
            slug: "fr-beaucoup",
            audioUrl: "/media/audio/word/g_beaucoup.mp3",
          },
        ],
      },
      {
        pattern: "ch / gn",
        sound: "/ʃ/ 与 /ɲ/",
        note: "ch 像轻声的「sh」；gn 接近中文「尼」快速滑过。",
        examples: [
          {
            word: "chat",
            ipa: "/ʃa/",
            zh: "猫",
            slug: "fr-chat",
            audioUrl: "/media/audio/word/g_chat.mp3",
          },
          {
            word: "montagne",
            ipa: "/mɔ̃.taɲ/",
            zh: "山",
            slug: "fr-montagne",
            audioUrl: "/media/audio/word/g_montagne.mp3",
          },
        ],
      },
      {
        pattern: "on / an / in 鼻元音",
        sound: "/ɔ̃/ /ɑ̃/ /ɛ̃/",
        note: "气流同时从鼻腔与口腔送出，末尾 n 或 m 不再单独弹音。",
        examples: [
          {
            word: "train",
            ipa: "/tʁɛ̃/",
            zh: "火车",
            slug: "fr-train",
            audioUrl: "/media/audio/word/g_train.mp3",
          },
          {
            word: "pain",
            ipa: "/pɛ̃/",
            zh: "面包",
            slug: "fr-pain",
            audioUrl: "/media/audio/word/g2_pain.mp3",
          },
        ],
      },
    ],
  },
  {
    id: "liaison",
    title: "常见连诵与省音",
    summary: "前一词静音的词尾辅音遇到后一词元音开头时，会自然滑到下一词词首。",
    rules: [
      {
        pattern: "s / x 连诵读 /z/",
        sound: "z 音桥接",
        note: "如 les amis 读作 /le.z‿a.mi/，复数冠词与名词连在一起。",
        examples: [
          {
            word: "ami",
            ipa: "/a.mi/",
            zh: "朋友",
            slug: "fr-ami",
            audioUrl: "/media/audio/word/g_ami.mp3",
          },
          {
            word: "heure",
            ipa: "/œʁ/",
            zh: "小时",
            slug: "fr-heure",
            audioUrl: "/media/audio/word/g_heure.mp3",
          },
        ],
      },
      {
        pattern: "t / d 连诵读 /t/",
        sound: "t 音桥接",
        note: "如 petit ami 读作 /pə.ti.t‿a.mi/，原本不发音的 t 被唤醒。",
        examples: [
          {
            word: "petit",
            ipa: "/pə.ti/",
            zh: "小的",
            slug: "fr-petit",
            audioUrl: "/media/audio/word/g_petit.mp3",
          },
          {
            word: "école",
            ipa: "/e.kɔl/",
            zh: "学校",
            slug: "fr-ecole",
            audioUrl: "/media/audio/word/g_ecole.mp3",
          },
        ],
      },
    ],
  },
];
