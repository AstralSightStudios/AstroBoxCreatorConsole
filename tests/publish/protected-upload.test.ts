import { test, expect, mock, beforeEach } from "bun:test";
import type { DownloadAssetDescriptor } from "../../app/logic/publish/manifest";
const calls: {url: string; body: any}[] = [];
const packet = "private service result";
const hash = new Bun.CryptoHasher("sha256").update(packet).digest("hex");
let enabled = true;
let watchface = false;
mock.module("~/api/astrobox/request", () => ({
  sendApiRequest: async (url: string, _method: string, _token: unknown, body: any) => {
    calls.push({url,body});
    if (url.endsWith("capabilities")) return {quickApp: enabled,watchface};
    if (url.endsWith("publish")) return {data:btoa(packet),hash,receipt:"secret-receipt"};
    if (url.endsWith("register")) return {ok:true};
    throw new Error("unexpected api");
  },
}));
mock.module("../../app/logic/publish/github-actions", () => ({
  ensureBase64: (b: ArrayBuffer) => Buffer.from(b).toString("base64"),
}));
const { prepareProtectedUploads } = await import("../../app/logic/publish/protected-upload");
const json=JSON.stringify({item:{id:"app",restype:"quick_app"},downloads:{one:{},two:{}},ext:{}});
function asset(platformId:string): DownloadAssetDescriptor {
  return {platformId,version:"1",encryptOnUpload:true,cryptoVersion:2,path:"downloads/app.rpk",file:new File(["original"],"app.rpk")};
}
beforeEach(()=>{calls.length=0;enabled=true;watchface=false});
test("watchface rollout is independent of quick apps",async()=>{
  const face=json.replace("quick_app","watchface");
  await expect(prepareProtectedUploads(face,[asset("one")])).rejects.toThrow("尚未开启");
  expect(calls.every(c=>c.url.endsWith("capabilities"))).toBe(true);
  watchface=true;
  const result=await prepareProtectedUploads(face,[asset("one")]);
  expect(JSON.parse(result.json).ext.resourceCryptoV2.one).toBe(hash);
});
test("shared package is protected only once, only ciphertext enters Git", async()=>{
  const assets=[asset("one"),asset("two")];
  const result=await prepareProtectedUploads(json,assets);
  expect(calls.filter(c=>c.url.endsWith("publish"))).toHaveLength(1);
  expect(assets[0].file).toBe(assets[1].file);
  expect(await assets[0].file.text()).toBe(packet);
  expect(result.json).not.toContain("secret-receipt");
  const manifest=JSON.parse(result.json);
  expect(manifest.ext.resourceCryptoV2).toEqual({one:hash,two:hash});
  expect(manifest.downloads.one.sha256).toBe(hash);
  await result.register({owner:"owner",name:"repo"},"a".repeat(40));
  expect(calls.at(-1)?.body.devices).toEqual(["one","two"]);
});
test("description-only edits keep V2 without uploading original or calling API", async()=>{
  const result=await prepareProtectedUploads(json,[{...asset("one"),skipUpload:true,existingV2Hash:hash}]);
  expect(JSON.parse(result.json).downloads.one.sha256).toBe(hash);
  expect(calls).toHaveLength(0);
});
test("V1 makes no V2 requests and leaves manifest intact", async()=>{
  const result=await prepareProtectedUploads(json,[{...asset("one"),cryptoVersion:1}]);
  expect(result.json).toBe(json);
  expect(calls).toHaveLength(0);
});
test("stop before upload if service disabled or a trial contains the same file", async()=>{
  enabled=false;
  await expect(prepareProtectedUploads(json,[asset("one")])).rejects.toThrow("尚未开启");
  enabled=true;
  await expect(prepareProtectedUploads(json,[asset("one")],undefined,[{...asset("two"),encryptOnUpload:false}])).rejects.toThrow("试用包");
  expect(calls.every(c=>c.url.endsWith("capabilities"))).toBe(true);
});
