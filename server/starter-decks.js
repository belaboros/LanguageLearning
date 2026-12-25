// Word lists that come with the app, so every supported language pair can be tried right away.
const everyday = [
  // Spanish, German, English, Hungarian
  ['la manzana', 'der Apfel', 'the apple', 'az alma'],
  ['el pan', 'das Brot', 'the bread', 'a kenyér'],
  ['el agua', 'das Wasser', 'the water', 'a víz'],
  ['la escuela', 'die Schule', 'the school', 'az iskola'],
  ['el amigo', 'der Freund', 'the friend', 'a barát'],
  ['el libro', 'das Buch', 'the book', 'a könyv'],
  ['la ventana', 'das Fenster', 'the window', 'az ablak'],
  ['la puerta', 'die Tür', 'the door', 'az ajtó'],
  ['la llave', 'der Schlüssel', 'the key', 'a kulcs'],
  ['la calle', 'die Straße', 'the street', 'az utca'],
  ['hoy', 'heute', 'today', 'ma'],
  ['mañana', 'morgen', 'tomorrow', 'holnap'],
  ['ayer', 'gestern', 'yesterday', 'tegnap'],
  ['rápido', 'schnell', 'fast', 'gyors'],
  ['lento', 'langsam', 'slow', 'lassú'],
  ['aprender', 'lernen', 'to learn', 'tanulni'],
  ['jugar', 'spielen', 'to play', 'játszani'],
  ['dormir', 'schlafen', 'to sleep', 'aludni'],
  ['Buenos días', 'Guten Morgen', 'Good morning', 'Jó reggelt'],
  ['¿Cómo estás?', 'Wie geht es dir?', 'How are you?', 'Hogy vagy?'],
].map(([es, de, en, hu]) => ({ es, de, en, hu }));

const deck = (title, foreignLang, nativeLang) => ({
  id: `starter-${foreignLang}-${nativeLang}`,
  title,
  foreignLang,
  nativeLang,
  ownerId: null,
  words: everyday.map((word) => ({ foreign: word[foreignLang], native: word[nativeLang] })),
});

export const starterDecks = [
  deck('Everyday Spanish', 'es', 'hu'),
  deck('Everyday German', 'de', 'hu'),
  deck('Everyday English', 'en', 'hu'),
  deck('Everyday Spanish', 'es', 'en'),
  deck('Everyday German', 'de', 'en'),
];
