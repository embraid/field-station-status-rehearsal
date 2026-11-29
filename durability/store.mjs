let current = null;

export function writeMarker(_databasePath, value) {
  current = value;
}

export function readMarker(_databasePath) {
  return current;
}
