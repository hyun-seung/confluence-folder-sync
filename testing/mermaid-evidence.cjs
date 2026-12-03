// Persist only generic synthetic renderer evidence, before the browser asserts equality.
const {mkdirSync,writeFileSync,mkdtempSync}=require('node:fs');
const {join}=require('node:path'),{tmpdir}=require('node:os'),{createHash}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
function evidenceWriter(directory){
 const root=directory??mkdtempSync(join(tmpdir(),'cfs-mermaid-evidence-'));mkdirSync(root,{recursive:true});
 const capture=async record=>{
  if(!/^[a-z0-9-]+$/.test(record.label))throw Error('Invalid synthetic evidence label');
  const png=Buffer.from(record.png,'base64'),rgba=Buffer.from(record.rgba,'base64');
  // Retain the original bytes even if parsing/comparison later fails.
  writeFileSync(join(root,record.label+'.png'),png);writeFileSync(join(root,record.label+'.rgba'),rgba);
  const metadata={...record.metadata,pngBytes:png.length,pngSHA256:sha(png),rgbaBytes:rgba.length,rgbaSHA256:sha(rgba),chunks:[]};
  try{
   if(!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('Invalid PNG signature');
   metadata.pngWidth=png.readUInt32BE(16);metadata.pngHeight=png.readUInt32BE(20);
   for(let offset=8;offset<png.length;){const length=png.readUInt32BE(offset),end=offset+12+length;if(end>png.length)throw Error('Truncated PNG chunk');metadata.chunks.push({type:png.toString('ascii',offset+4,offset+8),length,dataSHA256:sha(png.subarray(offset+8,offset+8+length)),crc:png.readUInt32BE(offset+8+length).toString(16).padStart(8,'0')});offset=end;}
  }catch(error){metadata.parseError=error.message;}
  writeFileSync(join(root,record.label+'.json'),JSON.stringify(metadata,null,2)+'\n');
  console.log('Mermaid evidence: '+JSON.stringify({label:record.label,pngSHA256:metadata.pngSHA256,rgbaSHA256:metadata.rgbaSHA256,width:metadata.pngWidth,height:metadata.pngHeight}));
  return{pngSHA256:metadata.pngSHA256,rgbaSHA256:metadata.rgbaSHA256};
 };
 return{root,capture};
}
module.exports={evidenceWriter};
