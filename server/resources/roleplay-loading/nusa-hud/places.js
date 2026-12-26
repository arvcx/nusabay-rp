/* Names of the city's districts, for the compass and the map.
 * [name, x, y, reach in metres]. The district is the entry whose centre is closest
 * relative to its reach; past every reach the player is at sea or in open country. */
window.NusaPlaces = (() => {
  'use strict';
  const AREAS = [
    ['LS International Airport', -1250, -2850, 900], ['LS International Airport', -950, -2500, 500],
    ['Elysian Island', -50, -2550, 520], ['Elysian Island', 250, -3050, 480],
    ['Port Terminal', 1000, -3050, 520], ['Banning', 250, -2050, 330],
    ['Cypress Flats', 850, -2200, 420], ['El Burro Heights', 1450, -2050, 480],
    ['Maze Bank Arena', -280, -1980, 260], ['La Puerta', -750, -1550, 380], ['La Puerta', -900, -1250, 220],
    ['Davis', 80, -1800, 260], ['Rancho', 430, -1800, 300], ['Chamberlain Hills', -160, -1570, 240],
    ['Strawberry', 150, -1350, 300], ['Little Seoul', -640, -900, 300], ['Vespucci Canals', -1060, -1030, 240],
    ['Vespucci Beach', -1300, -1450, 420], ['Del Perro Beach', -1750, -950, 430], ['Del Perro', -1550, -500, 260],
    ['Morningwood', -1400, -250, 230], ['Rockford Hills', -850, -150, 420], ['Burton', -380, -150, 220],
    ['Pillbox Hill', -60, -800, 330], ['Legion Square', 195, -930, 150], ['Mission Row', 420, -980, 200],
    ['Textile City', 410, -760, 190], ['Alta', 230, -330, 230], ['Hawick', 250, -80, 200],
    ['Downtown Vinewood', 300, 180, 300], ['West Vinewood', -350, 180, 300], ['East Vinewood', 850, -100, 280],
    ['Vinewood Racetrack', 1130, 170, 260], ['Mirror Park', 1120, -560, 340], ['La Mesa', 780, -1000, 330],
    ['La Mesa', 850, -1400, 280], ['Murrieta Heights', 1220, -1350, 340], ['Vinewood Hills', 250, 650, 420],
    ['Vinewood Hills', -350, 650, 420], ['Vinewood Hills', -950, 600, 420], ['Richman', -1550, 130, 330],
    ['Richman Glen', -1750, 450, 300], ['Pacific Bluffs', -2100, -250, 430], ['Galileo Observatory', -430, 1130, 330],
    ['Banham Canyon', -2650, 750, 620], ['Chumash', -3150, 950, 520], ['Tongva Hills', -1900, 1350, 700],
    ['Tongva Valley', -1450, 2050, 520], ['Great Chaparral', -350, 2350, 720], ['Zancudo River', -1150, 2750, 520],
    ['Lago Zancudo', -2850, 2650, 520], ['Fort Zancudo', -2150, 3150, 720], ['North Chumash', -2450, 4050, 650],
    ['Raton Canyon', -1350, 4400, 620], ['Cassidy Creek', -400, 4350, 480], ['Harmony', 550, 2700, 420],
    ['Redwood Lights', 1000, 2350, 380], ['Grand Senora Desert', 1500, 3150, 620], ['Grand Senora Desert', 2350, 3050, 600],
    ['Grand Senora Desert', 250, 3150, 560], ['Bolingbroke Penitentiary', 1700, 2600, 330], ['Sandy Shores', 1800, 3750, 420],
    ['Stab City', 80, 3680, 260], ['Alamo Sea', 900, 4150, 720], ['Grapeseed', 1950, 4900, 620],
    ['Mount Chiliad', 500, 5550, 820], ['Mount Gordo', 2800, 5800, 620], ['San Chianski Range', 2950, 4400, 620],
    ['Humane Labs', 3550, 3720, 330], ['Davis Quartz', 2920, 2800, 380], ['Ron Alternates Wind Farm', 2150, 1850, 520],
    ['Palmer-Taylor Power Station', 2720, 1530, 330], ['Tataviam Mountains', 2450, 550, 620], ['Land Act Dam', 1680, 0, 300],
    ['Land Act Reservoir', 1950, 280, 260], ['Palomino Highlands', 2350, -650, 560], ['Palomino Highlands', 2150, -1500, 560],
    ['Paleto Bay', -150, 6330, 520], ['Paleto Bay', -450, 6050, 300], ['Paleto Forest', -700, 5450, 520],
    ['Paleto Cove', -1500, 4980, 380], ['Procopio Beach', 1200, 6580, 620], ['Braddock Pass', 1900, 6000, 560],
    ['La Fuente Blanca', 1200, 1350, 520],
  ];
  function area(x, y) {
    let best = null, score = 1.35;
    for (const [name, ax, ay, r] of AREAS) {
      const s = Math.hypot(x - ax, y - ay) / r;
      if (s < score) { score = s; best = name; }
    }
    if (best) return best;
    return x < -3300 || x > 3900 || y < -3500 || y > 7000 ? 'Pacific Ocean' : 'San Andreas';
  }
  const WINDS = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
  return {
    AREAS, area,
    /** `bearing`: 0 north, 90 east. */
    wind: (bearing) => WINDS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8],
    distance: (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`),
  };
})();
