export const MAG_OUT = 0.26;
export const MAG_IN = 0.62;

export const CARBINE = {
  id: 'carbine', label: 'Carbine', model: 'MK18',
  recoil: 1, pitch: 1, pellets: 1,
  name: 'MK18 CARBINE',
  caliber: '5.56x45',
  rpm: 780,
  magSize: 30,
  reserve: 210,
  damage: 27,
  headMultiplier: 2.35,
  limbMultiplier: 0.82,
  muzzleVelocity: 860,
  falloffStart: 34,
  falloffEnd: 96,
  falloffFloor: 0.58,
  penetration: 0.85,
  reloadTactical: 2.05,
  reloadEmpty: 2.95,
  drawTime: 0.62,
  adsTime: 0.19,
  // spread in radians
  spreadBase: 0.0006,
  spreadAds: 0.00022,
  spreadMove: 0.0125,
  spreadAir: 0.030,
  spreadCrouch: 0.72,
  spreadPerShot: 0.00085,
  spreadDecay: 5.6,
  spreadMax: 0.026
};

export const SNIPER = {
  ...CARBINE, id: 'sniper', label: 'Sniper', model: 'SR-25', name: 'SR-25 SNIPER',
  caliber: '7.62×51', rpm: 68, magSize: 5, reserve: 45, damage: 118,
  falloffStart: 110, falloffEnd: 250, penetration: 1.3, recoil: 2.5, pitch: 0.68,
  reloadTactical: 2.45, reloadEmpty: 3.1, adsTime: 0.36, zoom: 6,
  spreadBase: 0.016, spreadAds: 0.00005, spreadMove: 0.026, semiOnly: true
};

export const ARSENAL = [
  CARBINE, SNIPER,
  {
    ...CARBINE, id: 'smg', label: 'SMG', model: 'VX-9', name: 'VX-9 SMG',
    caliber: '9×19', rpm: 960, magSize: 36, reserve: 216, damage: 22,
    falloffStart: 17, falloffEnd: 60, recoil: 0.76, pitch: 1.18,
    reloadTactical: 1.55, reloadEmpty: 2.1, adsTime: 0.14,
    spreadBase: 0.002, spreadMove: 0.008, spreadPerShot: 0.0016
  },
  {
    ...CARBINE, id: 'pistol', label: 'Auto pistol', model: 'P-18', name: 'P-18 AUTO PISTOL',
    caliber: '9×19', rpm: 1140, magSize: 20, reserve: 140, damage: 19,
    falloffStart: 12, falloffEnd: 50, recoil: 1.12, pitch: 1.38,
    reloadTactical: 1.15, reloadEmpty: 1.6, adsTime: 0.11,
    spreadBase: 0.003, spreadMove: 0.006, spreadPerShot: 0.0026
  },
  {
    ...CARBINE, id: 'shotgun', label: 'Shotgun', model: 'SG-12', name: 'SG-12 SHOTGUN',
    caliber: '12 GA', rpm: 132, magSize: 8, reserve: 48, damage: 19, pellets: 9,
    falloffStart: 9, falloffEnd: 30, falloffFloor: 0.24, recoil: 2.1, pitch: 0.78,
    reloadTactical: 2.4, reloadEmpty: 2.9, adsTime: 0.24,
    spreadBase: 0.048, spreadAds: 0.031, spreadMax: 0.055, semiOnly: true
  }
];
