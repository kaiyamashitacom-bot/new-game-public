"""海の戦いの目安 (GAME_RULES 6 章「海の戦いの 1 刻みの計算」、11/12 設計部 2 代目)。小数で計算する目安。sim は 1000 倍の整数・切り捨て。速い敵に追われる 2 日は入れていない。"""
# 海の戦いの目安 (設計部 2 代目の案)
L=6.0  # 兵力 % / (受けた打撃 ÷ 防御)
def armor(att_arm,def_arm):
    d=max(0,def_arm-att_arm); return max(0.5,1-0.03*d)
def battle(A,B,ticks=2000):
    # A,B: list of dict name,att,dfn,arm,hp
    for t in range(1,ticks+1):
        res=[]
        for me,op in ((A,B),(B,A)):
            dmg=[0.0]*len(op)
            tot=sum(o['dfn'] for o in op if o['hp']>0 and not o.get('gone'))
            for s in me:
                if s['hp']<=0 or s.get('gone'): continue
                for j,o in enumerate(op):
                    if o['hp']<=0 or o.get('gone'): continue
                    dmg[j]+=s['att']*s['hp']/100*o['dfn']/tot*armor(s['arm'],o['arm'])
            res.append(dmg)
        for side,dmg in ((B,res[0]),(A,res[1])):
            for j,o in enumerate(side):
                if o['hp']>0 and not o.get('gone'):
                    o['hp']-=L*dmg[j]/o['dfn']
                    if o['hp']<30: o['gone']=True
        a=[s for s in A if not s.get('gone')]; b=[s for s in B if not s.get('gone')]
        if not a or not b:
            return t/24, ('A' if a else 'B'), [round(s['hp']) for s in A],[round(s['hp']) for s in B]
BB=lambda:dict(att=45,dfn=200,arm=18,hp=100)
DD=lambda:dict(att=8,dfn=30,arm=1,hp=100)
CL=lambda:dict(att=14,dfn=60,arm=4,hp=100)
CA=lambda:dict(att=22,dfn=90,arm=8,hp=100)
print('BB2 v BB2',battle([BB(),BB()],[BB(),BB()]))
print('BB1 v DD4',battle([BB()],[DD() for _ in range(4)]))
print('CA2 v CL3',battle([CA(),CA()],[CL(),CL(),CL()]))
print('BB1+DD2 v CA2+DD2',battle([BB(),DD(),DD()],[CA(),CA(),DD(),DD()]))
