// Small RFC 6455 WebSocket server for text-only messages. No runtime dependencies.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

class Connection extends EventEmitter {
  constructor(socket){super();this.socket=socket;this.readyState=1;this.buffer=Buffer.alloc(0);this.fragment=[];this.fragmentOpcode=null;
    socket.on('data',b=>this.parse(b));socket.on('close',()=>{this.readyState=3;this.emit('close');});socket.on('error',()=>{this.readyState=3;});}
  frame(opcode,payload){if(this.readyState!==1)return;payload=Buffer.isBuffer(payload)?payload:Buffer.from(payload);const len=payload.length;let head;
    if(len<126){head=Buffer.from([0x80|opcode,len]);}else if(len<65536){head=Buffer.alloc(4);head[0]=0x80|opcode;head[1]=126;head.writeUInt16BE(len,2);}else{head=Buffer.alloc(10);head[0]=0x80|opcode;head[1]=127;head.writeBigUInt64BE(BigInt(len),2);}this.socket.write(Buffer.concat([head,payload]));}
  send(s){this.frame(1,String(s));}
  close(){if(this.readyState===1){this.frame(8,Buffer.alloc(0));this.socket.end();}}
  parse(b){this.buffer=Buffer.concat([this.buffer,b]);while(this.buffer.length>=2){const head=this.buffer;const fin=!!(head[0]&0x80),opcode=head[0]&15,masked=!!(head[1]&0x80);let len=head[1]&127,offset=2;
    if(len===126){if(head.length<4)return;len=head.readUInt16BE(2);offset=4;}
    if(len===127){if(head.length<10)return;const n=head.readBigUInt64BE(2);if(n>BigInt(1e6)){this.close();return;}len=Number(n);offset=10;}
    if(!masked){this.close();return;}if(head.length<offset+4+len)return;
    const mask=head.subarray(offset,offset+4);offset+=4;const body=Buffer.from(head.subarray(offset,offset+len));for(let i=0;i<body.length;i++)body[i]^=mask[i&3];this.buffer=head.subarray(offset+len);
    if(opcode===8){this.close();return;}if(opcode===9){this.frame(10,body);continue;}if(opcode===10)continue;
    if(opcode===1||opcode===0){if(opcode===1){this.fragment=[];this.fragmentOpcode=1;}if(this.fragmentOpcode!==1){this.close();return;}this.fragment.push(body);if(fin){const joined=Buffer.concat(this.fragment);this.fragment=[];this.fragmentOpcode=null;if(joined.length>1e5){this.close();return;}this.emit('message',joined);}}
  }}
}
export class WebSocketServer extends EventEmitter {
  constructor({server}){super();server.on('upgrade',(req,socket,head)=>{
    if(req.headers.upgrade?.toLowerCase()!=='websocket'||req.headers['sec-websocket-version']!=='13'||!req.headers['sec-websocket-key']){socket.destroy();return;}
    const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
    const connection=new Connection(socket);this.emit('connection',connection);if(head.length)connection.parse(head);
  });}
}
