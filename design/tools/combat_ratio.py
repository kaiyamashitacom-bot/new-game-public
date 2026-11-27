# 設計部: GAME_RULES 6 章 (18:1x 改訂、比の形) の陸の戦いの式を計算して、決着までの日数を見る (2026-11-11)
# 動かし方: python3 -I design/tools/combat_ratio.py
# 注: 計算を見やすくするため小数で計算している (本番は 1000 倍の整数・切り捨て)。日数は ±0.2 日ずれることがある
INF=dict(s=6,h=1,d=16,b=8,hard=0.0,arm=0,pen=3,w=2)
MTN=dict(s=6,h=1,d=18,b=9,hard=0.0,arm=0,pen=3,w=2)
TANK=dict(s=16,h=12,d=10,b=20,hard=0.9,arm=8,pen=10,w=2)
AT=dict(s=3,h=20,d=14,b=4,hard=0.0,arm=0,pen=14,w=1)
ART=dict(s=20,h=2,d=6,b=4,hard=0.0,arm=0,pen=4,w=1)
# 防御物 (GAME_RULES 6 章、21:52 追加): fort = dict(mul=守りの倍率, amul=攻める側の倍率, hp=耐久, sl=軽攻, sh=重攻, wall=防壁か, eng=攻める側に工兵がいるか)
# 耐久の削れ: 1 刻みに 攻める側の打撃 S × 0.02 (防壁は 0.05)、工兵がいれば ×3。耐久が 0 になると効き目が消える
# 防壁: 耐久があるあいだ、攻める打撃は全部壁に当たり、守る側は減らない (守る側は撃ち返す)
TRENCH=dict(mul=1.15,amul=1.0,hp=100,sl=0,sh=0,wall=False)
BUNKER=dict(mul=1.30,amul=1.0,hp=400,sl=8,sh=4,wall=False)
WALL=dict(mul=1.0,amul=1.0,hp=1500,sl=0,sh=0,wall=True)
FORTRESS=dict(mul=1.80,amul=1.0,hp=3000,sl=15,sh=10,wall=False)
def run(att,deff,dirs=1,K=1.0,defmul=1.0,attmul=1.0,ent=True,widthmul=1.0,max_days=300,fort=None,eng=False):
    fhp=fort['hp'] if fort else 0
    A=[dict(u,org=100.0,st=100.0,id=i) for i,u in enumerate(att)]
    D=[dict(u,org=100.0,st=100.0,id=i) for i,u in enumerate(deff)]
    Wd=int(12*widthmul); Wa=int(min(12+6*(dirs-1),24)*widthmul)
    def front(units,W,prev):
        # 前の列: 結束10以上。結束30未満は控え(結束30以上)と入れかえ
        ok=[u for u in units if u['org']>=10]
        ok.sort(key=lambda u:(-(u['org']>=30),-u['org'] if u['org']<30 else 0,u['id']))
        f=[];w=0
        for u in ok:
            if w+u['w']<=W: f.append(u); w+=u['w']
        return f
    for t in range(1,max_days*24+1):
        fa=front(A,Wa,None); fd=front(D,Wd,None)
        if not fa or not fd:
            return (t-1)/24, ('攻め' if not fd and fa else '守り' if not fa and fd else '同時'), A, D
        e=1+min(0.2,0.02*(t//24)) if ent else 1
        def hard(f): 
            tw=sum(u['w'] for u in f); return sum(u['hard']*u['w'] for u in f)/tw
        def avg(f,k):
            tw=sum(u['w'] for u in f); return sum(u[k]*u['w'] for u in f)/tw
        def strike(f,tgt):
            h=hard(tgt); arm=avg(tgt,'arm'); s=0
            for u in f:
                pf=max(0.5,min(1,1-(arm-u['pen'])*0.1))
                s+=(u['s']*(1-h)+u['h']*h)*u['st']/100*pf
            return s
        Sa=strike(fa,fd)*attmul; Sd=strike(fd,fa)
        fm=1.0; walled=False
        if fort and fhp>0:
            fm=fort['mul']; Sa*=fort['amul']
            ha=hard(fa); Sd+=fort['sl']*(1-ha)+fort['sh']*ha
            walled=fort['wall']
            fhp-=Sa*(0.05 if fort['wall'] else 0.02)*(3 if eng else 1)
        Td=sum(u['d']*u['st']/100 for u in fd)*defmul*e*fm
        Ta=sum(u['b']*u['st']/100 for u in fa)
        rd=max(0.1,min(4,Sa/Td)); ra=max(0.1,min(4,Sd/Ta))
        pa=avg(fa,'pen'); pd=avg(fd,'pen')
        for u in fd:
            if walled: break
            u['org']-=K*rd; u['st']-=0.1*K*rd
        for u in fa:
            u['org']-=K*ra; u['st']-=0.1*K*ra
    return None,'決着せず',A,D
def show(name,*a,**k):
    d,w,A,D=run(*a,**k)
    la=100-sum(u['st'] for u in A)/len(A); ld=100-sum(u['st'] for u in D)/len(D)
    print(f"{name:28s} {('%.1f日'%d) if d is not None else '—':>6} 勝ち={w}  兵力の減り 攻{la:.1f}% 守{ld:.1f}%")
import sys
for K in ((float(sys.argv[1]),) if len(sys.argv)>1 else (0.25,)):  # 22:45 既定を K=0.25 に (時の流れ 1 時間 = 1 か月)。前の値は引数 1.0
  print(f"--- 結束の減りの基準 K={K}")
  show("歩兵6対6 1方向",[INF]*6,[INF]*6,1,K)
  show("歩兵12対6 1方向",[INF]*12,[INF]*6,1,K)
  show("歩兵12対6 2方向",[INF]*12,[INF]*6,2,K)
  show("歩兵18対6 3方向",[INF]*18,[INF]*6,3,K)
  show("歩兵12対6 2方向 掘り込みなし",[INF]*12,[INF]*6,2,K,ent=False)
  show("歩兵12対6 2方向 山(+50%,幅60%)",[INF]*12,[MTN]*6,2,K,defmul=1.5,widthmul=0.6)
  show("歩兵12対6 2方向 森(+20%,幅80%)",[INF]*12,[INF]*6,2,K,defmul=1.2,widthmul=0.8)
  show("歩兵12対6 2方向 川越し(×0.7)",[INF]*12,[INF]*6,2,K,attmul=0.7)
  show("歩兵12対6 2方向 首都(+50%)",[INF]*12,[INF]*6,2,K,defmul=1.5)
  show("歩兵18対6 3方向 首都(+50%)",[INF]*18,[INF]*6,3,K,defmul=1.5)
  show("中戦車6対歩兵6 1方向",[TANK]*6,[INF]*6,1,K)
  show("中戦車6対歩兵4+対戦車4",[TANK]*6,[INF]*4+[AT]*4,1,K)
  show("歩兵8+砲兵4 対 歩兵6 1方向",[INF]*8+[ART]*4,[INF]*6,1,K)
  show("上陸 歩兵6対2 (×0.5)",[INF]*6,[INF]*2,1,K,attmul=0.5)
  show("上陸 歩兵6対2 首都(×0.5,+50%)",[INF]*6,[INF]*2,1,K,attmul=0.5,defmul=1.5)
  show("上陸 歩兵6対4 首都(×0.5,+50%)",[INF]*6,[INF]*4,1,K,attmul=0.5,defmul=1.5)
  print("--- 防御物 (歩兵 12 対 6・2 方向・平地)")
  show("防御物なし",[INF]*12,[INF]*6,2,K)
  show("塹壕",[INF]*12,[INF]*6,2,K,fort=TRENCH)
  show("トーチカ",[INF]*12,[INF]*6,2,K,fort=BUNKER)
  show("大要塞",[INF]*12,[INF]*6,2,K,fort=FORTRESS)
  show("防壁",[INF]*12,[INF]*6,2,K,fort=WALL)
  show("防壁・工兵あり",[INF]*12,[INF]*6,2,K,fort=WALL,eng=True)
  show("トーチカ・歩兵18 3方向",[INF]*18,[INF]*6,3,K,fort=BUNKER)
