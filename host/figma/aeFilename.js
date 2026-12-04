'use strict';

var windowsReserved = /[<>:"/\\|?*\x00-\x1f]/g;

function finishName(name, fallback, maxLength) {
  var base = name.slice(0, maxLength)
    .replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/, '') || fallback;
  return /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³]) *(?:\.|$)/i.test(base) ? '_' + base : base;
}

module.exports = function aeFilename(name, fallback, maxLength) {
  var base = String(name || fallback).replace(windowsReserved, '_').replace(/%/g, '_');
  return finishName(base, fallback, maxLength);
};

module.exports.fromPhotoshopLayer = function (name, fallback, maxLength, sourceExtension) {
  var base = String(name || '').replace(windowsReserved, '');
  if (sourceExtension) base = base.replace(sourceExtension, '');
  // AE decodes %HH in native footage paths. Ordinary percentage signs are safe.
  return finishName(base.replace(/%(?=[0-9a-f]{2})/gi, '_'), fallback, maxLength);
};
