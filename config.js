export const config = Object.freeze({
  hostCount: 4,
  physicalCores: 16,
  ramGb: 32,
  cpuOvercommit: 1.5,
  cpuRatePerHour: 3,
  ramRatePerHour: 0.5,
  images: ['Ubuntu 24.04', 'Debian 12', 'Fedora 41', 'Windows Server 2022'],
  defaultPlacement: 'best-fit'
});
export const cpuCapacity = config.physicalCores * config.cpuOvercommit;
