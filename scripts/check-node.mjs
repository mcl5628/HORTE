const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('\nHORTE needs Node.js 22.13 or newer. Install Node.js 24 LTS, reopen your terminal, and run npm install again.\n');
  process.exit(1);
}
