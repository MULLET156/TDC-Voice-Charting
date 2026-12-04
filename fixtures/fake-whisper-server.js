#!/usr/bin/env node
'use strict';
// Stands in for whisper.cpp's whisper-server in tests: same arguments, same /inference answer.
const http = require('node:http');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]);
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/inference') {
    let n = 0; let body = '';
    req.on('data', (c) => { n += c.length; body += c.toString('latin1'); });
    req.on('end', () => {
      const prompt = /name="prompt"\r\n\r\n([^\r]*)/.exec(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text: ` Crown on thirty, phase two. ${prompt && /CEREC/.test(prompt[1]) ? '' : '(no prompt)'}` }));
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('ok');
}).listen(port, '127.0.0.1');
