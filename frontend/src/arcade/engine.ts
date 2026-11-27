// Deterministic rules mirrored by core/arcade.py; no dependency or background worker.
const SHAPES = [ [[1,1,1,1]], [[1,1],[1,1]], [[0,1,0],[1,1,1]], [[0,1,1],[1,1,0]], [[1,1,0],[0,1,1]], [[1,0,0],[1,1,1]], [[0,0,1],[1,1,1]] ];
export type Action = 'L'|'R'|'T'|'D'|'H';
export class Game {
  board = Array.from({length:20},()=>Array<number>(10).fill(0));
  piece:number[][]=[]; x=3; y=0; kind=0; next=0; score=0; lines=0; pieces=0; over=false; actions='';
  constructor(public seed:number){this.next=this.random();this.spawn();}
  get level(){return 1+Math.floor(this.lines/10);}
  get dropDelay(){return Math.max(110,Math.round(800*0.975**this.pieces));}
  random(){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return this.seed%7;}
  spawn(){this.kind=this.next;this.next=this.random();this.piece=SHAPES[this.kind].map(r=>[...r]);this.x=3;this.y=0;this.over=!this.fits(this.x,this.y,this.piece);}
  fits(x:number,y:number,p=this.piece){return p.every((r,j)=>r.every((v,i)=>!v || (x+i>=0&&x+i<10&&y+j>=0&&y+j<20&&!this.board[y+j][x+i])));}
  lock(){this.piece.forEach((r,j)=>r.forEach((v,i)=>{if(v)this.board[this.y+j][this.x+i]=this.kind+1;}));const keep=this.board.filter(r=>r.some(v=>!v));const n=20-keep.length;this.score += [0,100,300,500,800][n]*this.level;this.lines+=n;this.board=[...Array.from({length:n},()=>Array<number>(10).fill(0)),...keep];this.pieces++;this.spawn();}
  act(a:Action){if(this.over||this.actions.length>=10000)return;this.actions+=a;
    if(a==='L'||a==='R'){const x=this.x+(a==='L'?-1:1);if(this.fits(x,this.y))this.x=x;}
    else if(a==='T'){const p=this.piece[0].map((_,i)=>this.piece.map(r=>r[i]).reverse());for(const k of [0,-1,1,-2,2])if(this.fits(this.x+k,this.y,p)){this.piece=p;this.x+=k;break;}}
    else if(a==='H'){while(this.fits(this.x,this.y+1))this.y++;this.lock();}
    else if(this.fits(this.x,this.y+1))this.y++;else this.lock();
  }
  cells(){const b=this.board.map(r=>[...r]);if(!this.over)this.piece.forEach((r,j)=>r.forEach((v,i)=>{if(v)b[this.y+j][this.x+i]=this.kind+1;}));return b.flat();}
  preview(){return SHAPES[this.next];}
}
