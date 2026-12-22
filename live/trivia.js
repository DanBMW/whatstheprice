/* Trivia rounds for What's The Price? Live only (Dan, 22 Dec 2026): record-breaking cars, which
 * brand came first, famous paintings that look like nothing much (artists named), real-or-fake car
 * names and a few silly focus checks. Two answers each, A or B; `ans` is the right one.
 * Photos are freely licensed images from Wikimedia Commons (credited on screen). Where a photo is
 * not of the exact item, the caption says so.
 * Every fact here was checked when written; keep new ones to things that are well documented.
 */
const F = (file) => 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file) + '?width=1280';

export const QUIZ = [
  /* ---- record-breaking cars ---- */
  { q: 'Which sold for more at auction?',
    a: { t: '1962 Ferrari 250 GTO', sub: 'Sold in 2018', img: F('1962_Ferrari_250_GTO_SP25.jpg') },
    b: { t: '1955 Mercedes-Benz 300 SLR Uhlenhaut Coup\u00e9', sub: 'Sold in 2022 (pictured: the 300 SLR racer)', img: F('Mercedes-Benz_300_SLR_1955.jpg') },
    ans: 'b', fact: 'The Mercedes made \u20ac135m in 2022, the most ever paid for a car. The Ferrari made $48.4m.' },
  { q: 'Which sold for more at auction?',
    a: { t: 'McLaren F1', sub: 'Sold in 2021', img: F('1996_McLaren_F1_Chassis_No_63_6.1_Front.jpg') },
    b: { t: 'James Bond\u2019s Aston Martin DB5', sub: 'Sold in 2019 (pictured: a DB5)', img: F('Aston_Martin_DB5_(Skyfall).jpg') },
    ans: 'a', fact: 'The McLaren F1 made $20.5m. The Bond DB5, gadgets and all, made $6.4m.' },

  /* ---- paintings that look like nothing much ---- */
  { q: 'Which sold for more?',
    a: { t: 'A 1930 painting by Piet Mondrian', sub: 'Sold in 2022 (pictured: a Mondrian from the same year)', img: F('Piet_Mondriaan,_1930_-_Mondrian_Composition_II_in_Red,_Blue,_and_Yellow.jpg') },
    b: { t: '1962 Ferrari 250 GTO', sub: 'Sold in 2018', img: F('1962_Ferrari_250_GTO_SP25.jpg') },
    ans: 'a', fact: 'Mondrian\u2019s Composition No. II made $51m in 2022. A few lines and squares beat the Ferrari\u2019s $48.4m.' },
  { q: 'Which sold for more?',
    a: { t: 'The Scream, by Edvard Munch', sub: 'Sold in 2012 (pictured: the 1893 version)', img: F('Edvard_Munch,_1893,_The_Scream,_oil,_tempera_and_pastel_on_cardboard,_91_x_73_cm,_National_Gallery_of_Norway.jpg') },
    b: { t: '1955 Mercedes-Benz 300 SLR Uhlenhaut Coup\u00e9', sub: 'Sold in 2022 (pictured: the 300 SLR racer)', img: F('Mercedes-Benz_300_SLR_1955.jpg') },
    ans: 'b', fact: 'A version of The Scream made $119.9m in 2012. The Mercedes made \u20ac135m, about $143m.' },
  { q: 'Which sold for more?',
    a: { t: 'Salvator Mundi, by Leonardo da Vinci', sub: 'Sold in 2017', img: F('Leonardo_da_Vinci,_Salvator_Mundi,_c.1500,_oil_on_walnut,_45.4_\u00d7_65.6_cm.jpg') },
    b: { t: '1955 Mercedes-Benz 300 SLR Uhlenhaut Coup\u00e9', sub: 'Sold in 2022 (pictured: the 300 SLR racer)', img: F('Mercedes-Benz_300_SLR_1955.jpg') },
    ans: 'a', fact: 'Salvator Mundi made $450.3m in 2017, the most ever paid for a painting.' },
  { q: 'Which sold for more?',
    a: { t: 'A banana duct-taped to a wall', sub: 'Comedian, by Maurizio Cattelan (pictured: an ordinary banana)', img: F('Cavendish_Banana_DS.jpg') },
    b: { t: 'A brand new Ferrari LaFerrari', sub: 'Price when new', img: F('LaFerrari_in_Beverly_Hills_(14563979888).jpg') },
    ans: 'a', fact: 'The banana made $6.2m at Sotheby\u2019s in 2024. The buyer then ate it.' },
  { q: 'Black Square, by Kazimir Malevich (1915), is\u2026',
    img: F('Kazimir_Malevich,_1915,_Black_Suprematic_Square,_oil_on_linen_canvas,_79.5_x_79.5_cm,_Tretyakov_Gallery,_Moscow.jpg'),
    a: { t: 'A world-famous painting in a Moscow gallery' }, b: { t: 'A paint sample left over from a decorator' },
    ans: 'a', fact: 'It\u2019s one of the most famous paintings of the 20th century, in the Tretyakov Gallery. Yes, really.' },
  { q: 'How many paintings did Vincent van Gogh sell in his lifetime, as far as we know?',
    img: F('VanGogh-starry_night_ballance1.jpg'),
    a: { t: 'About one' }, b: { t: 'About a hundred' },
    ans: 'a', fact: 'Just one that we know of, The Red Vineyard. The Starry Night (pictured) never sold in his lifetime.' },
  { q: 'Which is wider: the Mona Lisa, by Leonardo da Vinci, or a 32 inch TV?',
    img: F('Mona_Lisa,_by_Leonardo_da_Vinci,_from_C2RMF_retouched.jpg'),
    a: { t: 'The Mona Lisa' }, b: { t: 'A 32 inch TV' },
    ans: 'b', fact: 'The Mona Lisa is only 77 by 53 cm. A 32 inch TV is about 71 cm wide.' },

  /* ---- which came first? ---- */
  { q: 'Which came first?',
    a: { t: 'Ferrari', img: F('F40_Ferrari_20090509.jpg') }, b: { t: 'Lamborghini', img: F('Lamborghini_Countach_-_Flickr_-_exfordy_(2)_(cropped-2).jpg') },
    ans: 'a', fact: 'Ferrari built its first car in 1947. Lamborghini\u2019s first car came in 1963.' },
  { q: 'Which came first?', a: { t: 'Ford' }, b: { t: 'Cadillac' },
    ans: 'b', fact: 'Cadillac, 1902, built from what was left of Henry Ford\u2019s old company. Ford Motor Company came in 1903.' },
  { q: 'Which came first?', a: { t: 'BMW' }, b: { t: 'Audi' },
    ans: 'b', fact: 'August Horch started Audi in 1909. BMW began in 1916, making aircraft engines.' },
  { q: 'Which came first?', a: { t: 'Rolls-Royce' }, b: { t: 'Bentley' },
    ans: 'a', fact: 'Rolls-Royce was founded in 1906. Bentley followed in 1919.' },
  { q: 'Which came first?', a: { t: 'Honda' }, b: { t: 'Toyota' },
    ans: 'b', fact: 'Toyota Motor Co. was founded in 1937. Honda came in 1948.' },
  { q: 'Before its supercars, Lamborghini made\u2026', a: { t: 'Tractors' }, b: { t: 'Motorbikes' },
    ans: 'a', fact: 'Ferruccio Lamborghini made tractors from 1948. The company still does.' },
  { q: 'Long before cars, Peugeot made\u2026', a: { t: 'Pianos' }, b: { t: 'Pepper mills' },
    ans: 'b', fact: 'Peugeot pepper mills go back to the 1840s, and they still make them.' },

  /* ---- real or made up? ---- */
  { q: 'Which is a REAL car?', a: { t: 'Daihatsu Naked' }, b: { t: 'Toyota Snackbox' },
    ans: 'a', fact: 'The Daihatsu Naked was sold in Japan from 1999 to 2004. Sadly, no Snackbox.' },
  { q: 'Which is a REAL car?', a: { t: 'Suzuki Wobble' }, b: { t: 'Honda That\u2019s' },
    ans: 'b', fact: 'The Honda That\u2019s was a little Japanese city car from 2002.' },
  { q: 'Which is a REAL car?', a: { t: 'Nissan Snorkel' }, b: { t: 'Mazda Bongo Friendee' },
    ans: 'b', fact: 'The Mazda Bongo Friendee is a camper van. Plenty made it to the UK.' },

  /* ---- focus checks ---- */
  { q: 'Which weighs more?',
    a: { t: 'A BMW X5', img: F('2019_BMW_X5_M50d_Automatic_3.0.jpg') }, b: { t: 'An African elephant', img: F('African_Elephant_(Loxodonta_africana)_male_(17289351322).jpg') },
    ans: 'b', fact: 'An X5 is about 2.2 tonnes. A big male elephant can top 6 tonnes.' },
  { q: 'Focus check! Which one is a car?',
    a: { t: 'A rubber duck', img: F('Rubber_duckies_So_many_ducks.jpg') }, b: { t: 'A Ford Model T', img: F('1925_Ford_Model_T_touring.jpg') },
    ans: 'b', fact: 'Just checking you\u2019re still with us.' },
  { q: 'Which is taller?',
    a: { t: 'A fully grown giraffe', img: F('Giraffe_Mikumi_National_Park.jpg') }, b: { t: 'A London double-decker bus' },
    ans: 'a', fact: 'A tall giraffe reaches about 5.5 m. A London double-decker is about 4.4 m.' }
];

export const CREDIT = 'Photos: Wikimedia Commons';
