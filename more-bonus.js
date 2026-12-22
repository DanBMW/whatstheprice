/* Bonus rounds for "Which costs more?" (Dan, 22 Dec 2026: "add some fun price comparisons for the
 * actual game"). About every fifth pair is one of these instead of two forecourt cars.
 *  LIFE  - a forecourt car against an everyday-life cost in pounds. The car is picked so the two
 *          are close enough to be a real question.
 *  DUELS - famous record prices: art and auction cars. Shown in the currency they sold in.
 * Every figure is real and was checked on 22 Dec 2026 (source in `src`). Photos are freely licensed
 * from Wikimedia Commons and credited on the card. Keep new ones to well-documented prices.
 */
const F = (file) => 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(file) + '?width=900';

export const LIFE = [
  { t: 'A year\u2019s pay', sub: 'UK median, full-time, 2025', price: 39039, img: F('British_Currency_-_United_Kingdom_Money_-_GBP_Pounds.jpg'),
    credit: 'Photo: Tony Webster, CC BY 2.0', fact: 'The typical full-time UK salary was \u00a339,039 a year in April 2025.', src: 'ONS ASHE 2025' },
  { t: 'An average UK wedding', sub: 'Weddings in 2025', price: 21990, img: F('Wedding_cake_with_pillar_supports,_2009.jpg'),
    credit: 'Photo: shine oa, CC BY 2.0', fact: 'The average UK wedding cost \u00a321,990, about \u00a3272 per guest.', src: 'Hitched Wedding Industry Report, Jan 2026' },
  { t: 'A year at Eton', sub: 'School fees 2025/26, with VAT', price: 63299, img: F('MK17792_Eton_College_Chapel.jpg'),
    credit: 'Photo: Martin Kraft, CC BY-SA 3.0', fact: 'Eton charges \u00a321,099.60 a term with VAT, three terms a year. Before uniform and extras.', src: 'etoncollege.com fees page' }
];

export const DUELS = [
  { a: { t: 'A banana, duct-taped to a wall', sub: 'Maurizio Cattelan\u2019s \u201cComedian\u201d, sold 2024', img: F('Cavendish_Banana_DS.jpg'), show: '$6.2m', credit: 'Photo: Augustus Binu, CC BY-SA 3.0' },
    b: { t: 'A brand-new Ferrari LaFerrari', sub: 'Price new, 2013', img: F('LaFerrari_in_Beverly_Hills_(14563979888).jpg'), show: '$1.4m', credit: 'Photo: Axion23, CC BY 2.0' },
    ans: 'a', fact: 'The banana sold for $6.2m at Sotheby\u2019s. Then the buyer ate it. \ud83c\udf4c' },
  { a: { t: 'A 1930 painting by Piet Mondrian', sub: 'Sold 2022 (pictured: a Mondrian from 1930)', img: F('Piet_Mondriaan,_1930_-_Mondrian_Composition_II_in_Red,_Blue,_and_Yellow.jpg'), show: '$51m', credit: 'Wikimedia Commons' },
    b: { t: '1962 Ferrari 250 GTO', sub: 'Sold 2018', img: F('1962_Ferrari_250_GTO_SP25.jpg'), show: '$48.4m', credit: 'Wikimedia Commons' },
    ans: 'a', fact: 'A few lines and squares beat one of the most famous Ferraris ever.' },
  { a: { t: 'McLaren F1', sub: 'Sold 2021', img: F('1996_McLaren_F1_Chassis_No_63_6.1_Front.jpg'), show: '$20.5m', credit: 'Wikimedia Commons' },
    b: { t: 'James Bond\u2019s Aston Martin DB5', sub: 'Sold 2019 (pictured: a DB5)', img: F('Aston_Martin_DB5_(Skyfall).jpg'), show: '$6.4m', credit: 'Wikimedia Commons' },
    ans: 'a', fact: 'The McLaren made more than three Bond cars, gadgets and all.' },
  { a: { t: 'The Scream, by Edvard Munch', sub: 'Sold 2012 (pictured: the 1893 version)', img: F('Edvard_Munch,_1893,_The_Scream,_oil,_tempera_and_pastel_on_cardboard,_91_x_73_cm,_National_Gallery_of_Norway.jpg'), show: '$119.9m', credit: 'Wikimedia Commons' },
    b: { t: '1955 Mercedes-Benz 300 SLR Uhlenhaut Coup\u00e9', sub: 'Sold 2022 (pictured: the 300 SLR racer)', img: F('Mercedes-Benz_300_SLR_1955.jpg'), show: '\u20ac135m', credit: 'Wikimedia Commons' },
    ans: 'b', fact: 'The Mercedes made \u20ac135m (about $143m), the most ever paid for a car.' },
  { a: { t: 'Salvator Mundi, by Leonardo da Vinci', sub: 'Sold 2017', img: F('Leonardo_da_Vinci,_Salvator_Mundi,_c.1500,_oil_on_walnut,_45.4_\u00d7_65.6_cm.jpg'), show: '$450.3m', credit: 'Wikimedia Commons' },
    b: { t: '1955 Mercedes-Benz 300 SLR Uhlenhaut Coup\u00e9', sub: 'Sold 2022 (pictured: the 300 SLR racer)', img: F('Mercedes-Benz_300_SLR_1955.jpg'), show: '\u20ac135m', credit: 'Wikimedia Commons' },
    ans: 'a', fact: 'Salvator Mundi is the most expensive painting ever sold, over three times the Mercedes.' }
];
