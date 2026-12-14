const {performance}=require('node:perf_hooks');
const {seal,open}=require('../server/backup');
const assert=require('node:assert/strict');
const secret='test-only-key-for-backup-benchmark-123456789';
const results=[];
for(const [size,count] of [[1024,10],[100*1024,20],[1024*1024,20]]){
 const sample={version:1,createdAt:'2026-12-06T12:00:00Z',tables:{roles:[],users:[],tours:[],stops:[],departures:[],requests:[],audit_log:[],tour_images:[{image_key:'synthetic',content:'x'.repeat(size)}]}};
 const timings=[];let errors=0;const start=performance.now();
 for(let i=0;i<count;i++){const t=performance.now();try{assert.deepEqual(open(seal(sample,secret),secret),sample);}catch{errors++;}timings.push(performance.now()-t);}
 timings.sort((a,b)=>a-b);const seconds=(performance.now()-start)/1000;const p=n=>+timings[Math.ceil(timings.length*n)-1].toFixed(2);
 results.push({bytes:size,count,errors,seconds:+seconds.toFixed(3),opsPerSecond:+(count/seconds).toFixed(2),p50:p(.5),p95:p(.95),max:p(1)});
}
console.log(JSON.stringify({node:process.version,platform:process.platform,kind:'sequential synthetic codec benchmark, not HTTP load',results},null,2));
