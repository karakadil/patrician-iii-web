import test from 'node:test';
import assert from 'node:assert/strict';
import {unpackFile} from '../assets/packed.mjs';

test('Ascaron uncompressed and overlapping distance-one tokens',()=>{
  const raw=Uint8Array.of(0xfd,0xff,0xff,0xff,97,98,99);
  assert.deepEqual([...unpackFile(raw)],[97,98,99]);
  const bits=[];
  function put(value,count) {for(let i=0;i<count;i++) bits.push((value>>>i)&1);}
  put(0,1); put(65,8); // literal
  put(1,1); put(0,3); put(0,1); put(1,2); // distance 1, length 3
  const input=new Uint8Array(4+Math.ceil(bits.length/8)); input[0]=4;
  bits.forEach((b,i)=>{input[4+(i>>3)]|=b<<(i%8);});
  assert.deepEqual([...unpackFile(input)],[65,65,65,65]);
  assert.throws(()=>unpackFile(input.subarray(0,5)));
  assert.throws(()=>unpackFile(Uint8Array.of(2,0,0,0,1,0)));
});
