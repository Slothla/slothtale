// Sparse UTF-8/UTF-16 index into an immutable File/Blob. No full decoded copy is retained.
async function workshopTextIndex(file,signal) {
  if(!Number.isSafeInteger(file?.size)||file.size<0||file.size>8*1024*1024)
    throw Error('文件超过 8 MiB，请按会话拆分');
  const offsets=[{byte:0,char:0}],decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
  const check=()=>{if(signal?.aborted)throw Error('已取消');};
  let byte=0,char=0;
  while(byte<file.size) {
    check();
    const data=new Uint8Array(await file.slice(byte,byte+65536+3).arrayBuffer());
    check();
    let end=Math.min(65536,data.length);
    // End before the next UTF-8 leading byte. Validate the entire input, including EOF.
    while(end<data.length&&(data[end]&192)===128)end--;
    if(end<=0)throw Error('UTF-8 边界无效');
    char+=decoder.decode(data.subarray(0,end)).length;byte+=end;offsets.push({byte,char});
  }
  function before(pos) {
    let lo=0,hi=offsets.length-1;
    while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(offsets[mid].char<=pos)lo=mid;else hi=mid-1;}
    return lo;
  }
  return async function read(start,end) {
    check();
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>char||end-start>1024*1024)
      throw Error('原文区间越界，请缩短定位范围');
    const left=offsets[before(start)],right=offsets[before(end-1)+1];
    const data=await file.slice(left.byte,right.byte).arrayBuffer();check();
    return decoder.decode(data).slice(start-left.char,end-left.char);
  };
}

// Estimate the final chat envelope with the selected model's injected tokenizer.
function createWorkshopChunking(services, options) {
  const {context=8192,output=1024,margin=512,body=8000,overlap=500}=options;
  const integer=(n,min)=>Number.isSafeInteger(n)&&n>=min;
  if(![context,output,body].every(n=>integer(n,1))||!integer(margin,0)||!integer(overlap,0)||
     context<=output+margin||typeof services.countRequest!=='function'||typeof services.countText!=='function')
    throw Error('需要有效的模型窗口、输出预留和分词计数器');
  function tokens(value,fn) {
    const n=fn(value);
    if(!integer(n,0)||(!n && value.length))throw Error('分词器未返回有效用量');
    return n;
  }
  const countText=s=>s?tokens(s,services.countText):0;
  function measure(messages) {return tokens(messages,services.countRequest);}
  function fits(messages) {
    const encoder=new TextEncoder();
    return measure(messages)+output+margin<=context && countText(messages.at(-1).content)<=body &&
      messages.reduce((bytes,m)=>bytes+encoder.encode(m.content).length,0)<=1024*1024;
  }
  function leaves(rows,toMessages) {
    const chunks=[];
    let current=[],borrowed=0;
    const packet=refs=>toMessages({fragments:refs.map(material)});
    function material({message,start,end}) {
      const row=rows[message];
      return {message,speaker:row.speakerId,role:row.targetRole,start,text:row.text.slice(start,end)};
    }
    const fitsRefs=refs=>fits(packet(refs));
    function flush() {
      if(current.length<=borrowed)return;
      chunks.push(current);
      const last=current.at(-1);
      current=countText(material(last).text)<=Math.min(overlap,500)?[last]:[];
      borrowed=current.length;
    }
    for(const [message,row] of rows.entries()) {
      let start=0;
      while(start<row.text.length) {
        const ref=end=>({message,start,end});
        // Only a bounded prefix is materialized during search, even for one long message.
        let end=Math.min(row.text.length,start+8192);
        const boundary=i=>i>start&&i<row.text.length&&/[\uD800-\uDBFF]/.test(row.text[i-1])?i-1:i;
        end=boundary(end);
        if(!fitsRefs([...current,ref(end)])) {
          if(current.length>borrowed){flush();continue;}
          if(borrowed){current=[];borrowed=0;continue;}
          let lo=start+1,hi=end,best=start;
          while(lo<=hi){
            const mid=Math.floor((lo+hi)/2),safe=boundary(mid);
            if(fitsRefs([ref(safe)])){best=safe;lo=mid+1;}else hi=mid-1;
          }
          if(best<=start)throw Error('请求元数据或单个字符超过窗口，请提高预算');
          const newline=row.text.lastIndexOf('\n',best-1);
          end=newline>=start+(best-start)/2?newline+1:best;
        }
        current.push(ref(end));start=end;
        if(start<row.text.length)flush();
      }
    }
    flush();
    return {chunks,material};
  }
  return {context,output,margin,body,overlap,measure,countText,fits,leaves};
}
