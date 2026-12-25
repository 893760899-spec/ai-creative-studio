const {test}=require("node:test"),assert=require("node:assert/strict")
const c=require("./app/channels")
const cfg={id:"nano-banana",protocol:"gemini",max:1,confirmed:true,sizes:"2K"}
const d={model:cfg.id,type:"image",shape:"3:4",refs:["1"],imageSize:"2K"}
const pack=protocol=>c.packet(c.profile({...cfg,protocol}),d,{prompt:"test"},[{ext:"jpg",data:Buffer.from("x")}])
test("capability limits",()=>{
 c.validate(d,c.profile(cfg))
 for(const patch of [{max:0},{sizes:"4K"},{confirmed:false}])assert.throws(()=>c.validate(d,c.profile({...cfg,...patch})))
})
test("Gemini inline reference and result",()=>{
 const [url,b]=pack("gemini")
 assert.equal(url,"/models/nano-banana:generateContent")
 assert.equal(b.generationConfig.imageConfig.imageSize,"2K")
 assert.equal(c.extract({candidates:[{content:b.contents[0]}]}),"eA==")
})
test("chat & async",()=>{
 assert.equal(pack("chat")[1].messages[0].content[0].image_url.url,"data:image/jpeg;base64,eA==")
 assert.equal(pack("async")[1].async,true)
 assert.equal(c.extract({result:{data:[{b64_json:"x"}]}}),"x")
})

