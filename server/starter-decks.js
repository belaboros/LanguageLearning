// Word lists that are there on the first start, so the app can be tried right away.
const deck = (id, title, foreignLang, pairs) => ({
  id,
  title,
  foreignLang,
  nativeLang: 'en',
  ownerId: null,
  words: pairs.map(([foreign, native]) => ({ foreign, native })),
});

export const starterDecks = [
  deck('starter-de', 'Everyday German', 'de', [
    ['der Apfel', 'the apple'], ['das Brot', 'the bread'], ['das Wasser', 'the water'],
    ['die Schule', 'the school'], ['der Freund', 'the friend'], ['das Buch', 'the book'],
    ['das Fenster', 'the window'], ['die Tür', 'the door'], ['der Schlüssel', 'the key'],
    ['die Straße', 'the street'], ['heute', 'today'], ['morgen', 'tomorrow'],
    ['gestern', 'yesterday'], ['schnell', 'fast'], ['langsam', 'slow'],
    ['lernen', 'to learn'], ['spielen', 'to play'], ['schlafen', 'to sleep'],
    ['Guten Morgen', 'Good morning'], ['Wie geht es dir?', 'How are you?'],
  ]),
  deck('starter-es', 'Everyday Spanish', 'es', [
    ['la manzana', 'the apple'], ['el pan', 'the bread'], ['el agua', 'the water'],
    ['la escuela', 'the school'], ['el amigo', 'the friend'], ['el libro', 'the book'],
    ['la ventana', 'the window'], ['la puerta', 'the door'], ['la llave', 'the key'],
    ['la calle', 'the street'], ['hoy', 'today'], ['mañana', 'tomorrow'],
    ['ayer', 'yesterday'], ['rápido', 'fast'], ['lento', 'slow'],
    ['aprender', 'to learn'], ['jugar', 'to play'], ['dormir', 'to sleep'],
    ['Buenos días', 'Good morning'], ['¿Cómo estás?', 'How are you?'],
  ]),
];
