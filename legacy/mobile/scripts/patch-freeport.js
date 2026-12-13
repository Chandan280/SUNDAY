const fs = require('fs');
const path = require('path');

const target = path.join(__dirname, '..', 'node_modules', 'freeport-async', 'index.js');

if (!fs.existsSync(target)) {
  process.exit(0);
}

const source = fs.readFileSync(target, 'utf8');
if (source.includes('port > 65535')) {
  process.exit(0);
}

const needle = 'function testPortAsync(port, hostname) {\n  return new Promise(function(fulfill, reject) {';
const replacement = `${needle}
    if (port < 0 || port > 65535) {
      setTimeout(() => fulfill(false), 0);
      return;
    }`;

if (!source.includes(needle)) {
  process.exit(0);
}

fs.writeFileSync(target, source.replace(needle, replacement));
