import json,sys,hashlib
seg,ftype,prefix=sys.argv[1],sys.argv[2],sys.argv[3]; files=sys.argv[4:]
firms={}
for f in files:
    t=open(f).read(); i=t.find('{"requestId"')
    if i<0: continue
    for r in json.loads(t[i:]).get('results',[]):
        dom=(r.get('domain') or '').lower().replace('www.','') or None
        loc=r.get('location') or {}
        li=((r.get('socialLinks') or {}).get('linkedin') or '').replace('https://www.linkedin.com/company/','')
        firms[dom or r['name'].lower()]=[r['name'],dom,loc.get('country'),loc.get('city'),(r.get('employeeCount') or {}).get('exact'),li or None,r.get('industry')]
L=list(firms.values()); print('firms',len(L))
n=i=0
while i<len(L):
    size=700
    while True:
        mod='export default '+json.dumps({'seg':seg,'type':ftype,'rows':L[i:i+size]},ensure_ascii=False,separators=(',',':'))+';\n'
        if len(mod.encode())<62000: break
        size=int(size*0.9)
    open(f'{prefix}{n}.ts','w').write(mod)
    print(f'{prefix}{n}.ts',len(mod.encode()),hashlib.sha256(mod.encode()).hexdigest(),size if i+size<len(L) else len(L)-i)
    i+=size;n+=1
