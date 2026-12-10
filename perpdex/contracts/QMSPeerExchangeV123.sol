// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;
// Testnet-only collateral, no initial pool mint.
contract QMSPeerTokenV123 {
    string public constant name="QMS Peer Test USDC";
    string public constant symbol="tUSDC";
    uint8 public constant decimals=6;
    uint256 public constant FAUCET_AMOUNT=10_000*1e6;
    uint256 public totalSupply;
    mapping(address=>uint256) public balanceOf;
    mapping(address=>mapping(address=>uint256)) public allowance;
    mapping(address=>bool) public claimed;
    event Transfer(address indexed from,address indexed to,uint256 amount);
    event Approval(address indexed owner,address indexed spender,uint256 amount);
    constructor(uint256 seed){require(block.chainid==31337||block.chainid==19480,"testnet only");totalSupply=seed;balanceOf[msg.sender]=seed;emit Transfer(address(0),msg.sender,seed);}
    function faucet() external {require(!claimed[msg.sender],"claimed");claimed[msg.sender]=true;balanceOf[msg.sender]+=FAUCET_AMOUNT;totalSupply+=FAUCET_AMOUNT;emit Transfer(address(0),msg.sender,FAUCET_AMOUNT);}
    function approve(address s,uint256 n) external returns(bool){allowance[msg.sender][s]=n;emit Approval(msg.sender,s,n);return true;}
    function transfer(address to,uint256 n) external returns(bool){_transfer(msg.sender,to,n);return true;}
    function transferFrom(address from,address to,uint256 n) external returns(bool){require(allowance[from][msg.sender]>=n,"allowance");allowance[from][msg.sender]-=n;_transfer(from,to,n);return true;}
    function _transfer(address from,address to,uint256 n) private {require(to!=address(0)&&balanceOf[from]>=n,"balance");balanceOf[from]-=n;balanceOf[to]+=n;emit Transfer(from,to,n);}
}
contract QMSPeerExchangeV123 {
 uint256 public constant UNIT=1e6; uint256 public constant MAX_NOTIONAL=1_000_000*UNIT;
 uint256 public constant EXECUTION_FEE=0.0002 ether; uint256 public constant LIQUIDATION_BOND=0.0002 ether;
 uint256 public constant MAINTENANCE_BPS=50; uint256 public constant CLOSE_FEE_BPS=5; uint256 public constant LIQUIDATION_BPS=50;
 uint256 private constant HALF_N=0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
 QMSPeerTokenV123 public immutable collateral; address public immutable quoteSigner; address public immutable treasury;
 uint256 public totalAvailable; uint256 public totalReserved; uint256 public totalLocked; uint256 public feeBalance; uint256 public totalFees; uint256 public nativeEscrow; uint256 public totalNativeClaims;
 uint256 public orderCount; uint256 public positionCount;
 address public immutable qlp;
 uint256 public constant QLP_SEED=100_000*UNIT;
 uint256 public constant QLP_RESERVE=80_000*UNIT;
 uint256 public constant QLP_MAX_OPEN=20_000*UNIT;
 uint256 public constant QLP_MAX_TRADE=10_000*UNIT;
 mapping(bytes32=>bool) public rfqUsed;
 struct Rfq {uint8 kind;address trader;uint8 market;bool buy;uint8 leverage;uint256 limit;uint256 qty;uint256 price;uint256 expiry;uint256 refId;uint256 remaining;uint256 salt;}

 mapping(address=>uint256) public available; mapping(address=>uint256) public nativeClaims; mapping(address=>uint256) public activeNotional; mapping(address=>uint256) public pendingNotional;
 struct Order {address trader;uint8 market;bool isBuy;uint256 price;uint256 size;uint8 leverage;uint256 expiry;uint256 cap;uint256 reserved;uint256 execFee;uint256 bond;uint8 status;}
 struct Position {address buyer;address seller;uint8 market;uint256 size;uint256 entry;uint256 buyMargin;uint256 sellMargin;uint256 buyBond;uint256 sellBond;bool closed;uint256 exitPrice;uint256 buyPayout;uint256 sellPayout;uint8 reason;uint256 successor;}
 mapping(uint256=>Order) public orders; mapping(uint256=>Position) public positions;
 mapping(address=>uint256[]) private orderIds; mapping(address=>uint256[]) private positionIds;
 event Placed(uint256 indexed id,address indexed trader); event Cancelled(uint256 indexed id); event Matched(uint256 indexed id,uint256 indexed maker,uint256 indexed taker,uint256 size,uint256 price); event Settled(uint256 indexed id,uint8 reason,uint256 price,uint256 successor);
 constructor(address signer_,address treasury_,address qlp_){require(block.chainid==31337||block.chainid==19480,"testnet only");require(signer_!=address(0)&&treasury_!=address(0)&&qlp_!=address(0)&&signer_!=treasury_&&qlp_!=signer_&&qlp_!=treasury_,"roles");quoteSigner=signer_;treasury=treasury_;qlp=qlp_;collateral=new QMSPeerTokenV123(QLP_SEED);_credit(qlp_,QLP_SEED);}
 function accountedBalance() external view returns(uint256){return totalAvailable+totalReserved+totalLocked+feeBalance;}
 function accountedNative() external view returns(uint256){return nativeEscrow+totalNativeClaims;}
 function accountOrderCount(address a) external view returns(uint256){return orderIds[a].length;}
 function accountOrderAt(address a,uint256 i) external view returns(uint256){return orderIds[a][i];}
 function accountPositionCount(address a) external view returns(uint256){return positionIds[a].length;}
 function accountPositionAt(address a,uint256 i) external view returns(uint256){return positionIds[a][i];}
 function deposit(uint256 n) external {require(n>0&&collateral.transferFrom(msg.sender,address(this),n),"deposit");_credit(msg.sender,n);}
 function withdraw(uint256 n) external {require(n>0,"zero");_debit(msg.sender,n);require(collateral.transfer(msg.sender,n),"transfer");}
 function withdrawFees(uint256 n) external {require(msg.sender==treasury&&n>0&&n<=feeBalance,"treasury");feeBalance-=n;require(collateral.transfer(treasury,n),"transfer");}
 function claimExecutionFees() external {uint256 n=nativeClaims[msg.sender];require(n>0,"no claim");nativeClaims[msg.sender]=0;totalNativeClaims-=n;(bool ok,)=payable(msg.sender).call{value:n}("");require(ok,"native transfer");}
 function _credit(address a,uint256 n) private {available[a]+=n;totalAvailable+=n;}
 function _debit(address a,uint256 n) private {require(available[a]>=n,"margin");available[a]-=n;totalAvailable-=n;}
 function _collect(uint256 n) private {feeBalance+=n;totalFees+=n;}
 function _award(address a,uint256 n) private {nativeEscrow-=n;nativeClaims[a]+=n;totalNativeClaims+=n;}
 function _value(uint256 q,uint256 p) private pure returns(uint256){require(q>0&&q<=1e13&&p>0&&p<=1e14,"price or size");return (q*p+UNIT-1)/UNIT;}
 function _fee(uint256 v,uint256 b) private pure returns(uint256){return (v*b+9999)/10000;}
 function maxLeverageFor(uint256 v) public pure returns(uint8){if(v>MAX_NOTIONAL)return 0;if(v>500_000*UNIT)return 25;if(v>100_000*UNIT)return 50;return 100;}
 function _cost(uint256 q,uint256 p,uint8 lev,uint256 b) private pure returns(uint256 m,uint256 f){uint256 v=_value(q,p);require(v>=UNIT&&lev>0&&lev<=maxLeverageFor(v),"risk leverage or notional");return ((v+lev-1)/lev,_fee(v,b));}
 function _capacity(address a,uint256 v) private view {require(activeNotional[a]+pendingNotional[a]+v<=MAX_NOTIONAL,"account exposure");}
 function placeLimit(uint8 market,bool buy,uint256 price,uint256 size,uint8 lev,uint256 expiry,uint256 cap) external payable returns(uint256 id){
  require(msg.sender!=qlp,"QLP signed RFQ only"); require(market<2&&expiry>block.timestamp&&expiry<=block.timestamp+86400,"terms"); require(msg.value==EXECUTION_FEE+LIQUIDATION_BOND,"execution fee and bond");require(cap>=price&&cap<=1e14,"cap");
  (uint256 m,uint256 f)=_cost(size,cap,lev,2);uint256 v=_value(size,cap);_capacity(msg.sender,v);_debit(msg.sender,m+f);totalReserved+=m+f;pendingNotional[msg.sender]+=v;nativeEscrow+=msg.value;
  id=++orderCount;orders[id]=Order(msg.sender,market,buy,price,size,lev,expiry,cap,m+f,EXECUTION_FEE,LIQUIDATION_BOND,1);orderIds[msg.sender].push(id);emit Placed(id,msg.sender);
 }
 function cancelLimit(uint256 id) external {Order storage o=orders[id];require(o.status==1&&(msg.sender==o.trader||block.timestamp>=o.expiry),"cancel");pendingNotional[o.trader]-=_value(o.size,o.cap);totalReserved-=o.reserved;_credit(o.trader,o.reserved);_award(o.trader,o.execFee+o.bond);o.reserved=0;o.execFee=0;o.bond=0;o.status=3;emit Cancelled(id);}
 // Each signed quote binds every execution field and the exact remaining sizes. No stale quote replay after partial fill.
 function matchDigest(uint8 kind,uint256 maker,uint256 taker,address trader,uint8 lev,uint256 limit,uint256 qty,uint256 price,uint256 expiry,uint256 makerRemaining,uint256 takerRemaining) public view returns(bytes32){return keccak256(abi.encode(keccak256("QMS_PEER_EXCHANGE_123"),block.chainid,address(this),kind,maker,taker,trader,lev,limit,qty,price,expiry,makerRemaining,takerRemaining));}
 function liquidationDigest(uint256 id,uint256 price,uint256 expiry) public view returns(bytes32){return keccak256(abi.encode(keccak256("QMS_PEER_LIQUIDATE_123"),block.chainid,address(this),id,price,expiry));}
 function _quote(bytes32 h,uint256 expiry,bytes calldata sig) private view {_verifyQuote(h,expiry,sig,quoteSigner);}
 function _verifyQuote(bytes32 h,uint256 expiry,bytes calldata sig,address expected) private view {require(expiry>=block.timestamp&&expiry<=block.timestamp+120,"quote expiry");require(sig.length==65,"signature length");bytes32 r=bytes32(sig[:32]);bytes32 s=bytes32(sig[32:64]);uint8 v=uint8(sig[64]);require(uint256(s)<=HALF_N&&(v==27||v==28)&&ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32",h)),v,r,s)==expected,"quote signature");}
 function _active(Order storage o,uint256 price,uint256 qty) private view {require(o.status==1&&o.expiry>block.timestamp&&qty>0&&qty<=o.size,"inactive or size");require(o.isBuy?price<=o.price&&price<=o.cap:price>=o.price,"limit or cap");}
 function _consume(uint256 id,uint256 qty,uint256 price,address executor) private returns(uint256 margin,uint256 bond){Order storage o=orders[id];_active(o,price,qty);uint256 fee;(margin,fee)=_cost(qty,price,o.leverage,2);uint256 oldSize=o.size;uint256 rem=oldSize-qty;uint256 remainReserve;uint256 remainExposure;
  if(rem>0){(uint256 m,uint256 f)=_cost(rem,o.cap,o.leverage,2);remainReserve=m+f;remainExposure=_value(rem,o.cap);}
  // Rounding may cost a few micro tokens. Use available margin only if necessary, never another account's funds.
  uint256 needed=margin+fee+remainReserve;uint256 previous=o.reserved;totalReserved-=previous;if(previous>=needed)_credit(o.trader,previous-needed);else _debit(o.trader,needed-previous);
  totalReserved+=remainReserve;pendingNotional[o.trader]-=_value(oldSize,o.cap)-remainExposure;o.reserved=remainReserve;o.size=rem;
  uint256 reward=rem==0?o.execFee:o.execFee*qty/oldSize;bond=rem==0?o.bond:o.bond*qty/oldSize;o.execFee-=reward;o.bond-=bond;_award(executor,reward);_collect(fee);if(rem==0)o.status=2;
 }
 function _newPosition(address buyer,address seller,uint8 market,uint256 qty,uint256 price,uint256 bm,uint256 sm,uint256 bb,uint256 sb,uint256 maker,uint256 taker) private returns(uint256 id){
  require(buyer!=seller,"self match");uint256 value=_value(qty,price);_capacity(buyer,value);_capacity(seller,value);uint256 floor=_fee(value,MAINTENANCE_BPS)+_fee(value,CLOSE_FEE_BPS);require(bm>floor&&sm>floor,"entry maintenance");activeNotional[buyer]+=value;activeNotional[seller]+=value;totalLocked+=bm+sm;id=++positionCount;positions[id]=Position(buyer,seller,market,qty,price,bm,sm,bb,sb,false,0,0,0,0,0);positionIds[buyer].push(id);positionIds[seller].push(id);emit Matched(id,maker,taker,qty,price);
 }
 function takeMarket(uint256 maker,uint8 lev,uint256 limit,uint256 qty,uint256 price,uint256 expiry,bytes calldata sig) external payable returns(uint256){Order storage a=orders[maker];require(msg.sender!=qlp&&msg.sender!=a.trader&&msg.value==LIQUIDATION_BOND,"self or bond");_active(a,price,qty);require(a.isBuy?price>=limit:price<=limit,"slippage");require(price==a.price,"maker price");_quote(matchDigest(0,maker,0,msg.sender,lev,limit,qty,price,expiry,a.size,0),expiry,sig);(uint256 m,uint256 f)=_cost(qty,price,lev,5);_debit(msg.sender,m+f);_collect(f);nativeEscrow+=msg.value;(uint256 am,uint256 ab)=_consume(maker,qty,price,a.trader);return a.isBuy?_newPosition(a.trader,msg.sender,a.market,qty,price,am,m,ab,msg.value,maker,0):_newPosition(msg.sender,a.trader,a.market,qty,price,m,am,msg.value,ab,maker,0);}
 function matchLimits(uint256 maker,uint256 taker,uint256 qty,uint256 price,uint256 expiry,bytes calldata sig) external returns(uint256){Order storage a=orders[maker];Order storage b=orders[taker];require(maker<taker&&a.trader!=b.trader&&a.isBuy!=b.isBuy&&a.market==b.market&&price==a.price,"opposing orders");_active(a,price,qty);_active(b,price,qty);_quote(matchDigest(1,maker,taker,address(0),0,0,qty,price,expiry,a.size,b.size),expiry,sig);(uint256 am,uint256 ab)=_consume(maker,qty,price,msg.sender);(uint256 bm,uint256 bb)=_consume(taker,qty,price,msg.sender);return a.isBuy?_newPosition(a.trader,b.trader,a.market,qty,price,am,bm,ab,bb,maker,taker):_newPosition(b.trader,a.trader,a.market,qty,price,bm,am,bb,ab,maker,taker);}
 function riskAt(uint256 id,uint256 price) public view returns(int256 buyEquity,int256 sellEquity,uint256 maintenance,uint256 closeFee,bool buyUnsafe,bool sellUnsafe){Position storage p=positions[id];require(p.buyer!=address(0)&&!p.closed,"position");uint256 v=_value(p.size,price);int256 pnl=(int256(price)-int256(p.entry))*int256(p.size)/int256(UNIT);buyEquity=int256(p.buyMargin)+pnl;sellEquity=int256(p.sellMargin)-pnl;maintenance=_fee(v,MAINTENANCE_BPS);closeFee=_fee(v,CLOSE_FEE_BPS);int256 floor=int256(maintenance+closeFee);buyUnsafe=buyEquity<=floor;sellUnsafe=sellEquity<=floor;}
 function liquidationPrices(uint256 id) external view returns(uint256 longPrice,uint256 shortPrice){Position storage p=positions[id];require(p.buyer!=address(0)&&!p.closed,"position");uint256 base=p.entry*p.size;uint256 bm=p.buyMargin*UNIT;uint256 sm=p.sellMargin*UNIT;uint256 rate=MAINTENANCE_BPS+CLOSE_FEE_BPS;if(base>bm){uint256 d=p.size*(10000-rate);longPrice=((base-bm)*10000+d-1)/d;}shortPrice=(base+sm)*10000/(p.size*(10000+rate));}
 function _payout(Position storage p,int256 raw) private view returns(uint256 buy,uint256 sell){uint256 escrow=p.buyMargin+p.sellMargin;buy=raw<=0?0:uint256(raw)>=escrow?escrow:uint256(raw);sell=escrow-buy;}
 function riskMetrics(uint256 id,uint256 price) external view returns(int256 buyPnl,int256 sellPnl,int256 buyRoeBps,int256 sellRoeBps){Position storage p=positions[id];(int256 raw,,,uint256 fee,,)=riskAt(id,price);(uint256 buy,uint256 sell)=_payout(p,raw);buyPnl=int256(buy>fee?buy-fee:0)-int256(p.buyMargin);sellPnl=int256(sell>fee?sell-fee:0)-int256(p.sellMargin);buyRoeBps=buyPnl*10000/int256(p.buyMargin);sellRoeBps=sellPnl*10000/int256(p.sellMargin);}
 function _archive(Position storage p,uint256 price,uint256 buy,uint256 sell,uint8 reason) private {uint256 value=_value(p.size,p.entry);activeNotional[p.buyer]-=value;activeNotional[p.seller]-=value;totalLocked-=p.buyMargin+p.sellMargin;p.closed=true;p.exitPrice=price;p.buyPayout=buy;p.sellPayout=sell;p.reason=reason;}
 // Voluntary close is a full-leg transfer: a resting order replaces the exiting party. The other party's exposure continues with marked equity.
 function closeWithOrder(uint256 id,uint256 maker,uint256 price,uint256 expiry,bytes calldata sig) external returns(uint256 next){Position storage p=positions[id];Order storage a=orders[maker];bool buy=msg.sender==p.buyer;require(p.buyer!=qlp&&p.seller!=qlp,"use QLP close");require(!p.closed&&(buy||msg.sender==p.seller),"owner");require(a.isBuy==buy&&a.market==p.market&&a.trader!=p.buyer&&a.trader!=p.seller&&price==a.price,"replacement");_active(a,price,p.size);_quote(matchDigest(2,maker,id,msg.sender,0,0,p.size,price,expiry,a.size,0),expiry,sig);(int256 raw,,,uint256 fee,bool bu,bool su)=riskAt(id,price);require(!bu&&!su,"liquidation required");(uint256 bp,uint256 sp)=_payout(p,raw);uint256 pay=buy?bp:sp;require(pay>=fee,"close fee");_collect(fee);_credit(msg.sender,pay-fee);_award(msg.sender,buy?p.buyBond:p.sellBond);(uint256 nm,uint256 nb)=_consume(maker,p.size,price,a.trader);_archive(p,price,buy?bp-fee:bp,buy?sp:sp-fee,2);next=buy?_newPosition(a.trader,p.seller,p.market,p.size,price,nm,sp,nb,p.sellBond,maker,id):_newPosition(p.buyer,a.trader,p.market,p.size,price,bp,nm,p.buyBond,nb,maker,id);p.successor=next;emit Settled(id,2,price,next);}
 // When one leg is unsafe the isolated pair is settled; healthy counterparty is auto-deleveraged, not given an unfunded position.
 function liquidateQuoted(uint256 id,uint256 price,uint256 expiry,bytes calldata sig) external {Position storage p=positions[id];_quote(liquidationDigest(id,price,expiry),expiry,sig);(int256 raw,,,uint256 fee,bool bu,bool su)=riskAt(id,price);require(bu||su,"healthy");(uint256 bp,uint256 sp)=_payout(p,raw);uint256 bf=bp<fee?bp:fee;uint256 sf=sp<fee?sp:fee;bp-=bf;sp-=sf;uint256 penalty=_fee(_value(p.size,price),LIQUIDATION_BPS);uint256 bpen=bu?(bp<penalty?bp:penalty):0;uint256 spen=su?(sp<penalty?sp:penalty):0;bp-=bpen;sp-=spen;_collect(bf+sf+bpen+spen);_archive(p,price,bp,sp,bu&&su?5:bu?3:4);_credit(p.buyer,bp);_credit(p.seller,sp);_award(msg.sender,p.buyBond+p.sellBond);emit Settled(id,p.reason,price,0);}

 // Both the live price signer and the dedicated QLP account authorize the exact trade.
 // No QLP order creation, cancellation, or gas-consuming quote refresh transaction.
 function rfqDigest(Rfq calldata q) public view returns(bytes32){return keccak256(abi.encode(keccak256("QMS_BOUNDED_RFQ_123"),block.chainid,address(this),qlp,q));}
 function _authorizeRfq(Rfq calldata q,bytes calldata priceSig,bytes calldata makerSig) private {
  require(q.trader!=address(0)&&q.trader!=qlp&&q.market<2,"RFQ trader/market");
  bytes32 h=rfqDigest(q);require(!rfqUsed[h],"RFQ used");
  _verifyQuote(h,q.expiry,priceSig,quoteSigner);_verifyQuote(h,q.expiry,makerSig,qlp);rfqUsed[h]=true;
 }
 function qlpCanOpen(uint256 qty,uint256 price) public view returns(bool){
  if(qty==0||qty>1e13||price==0||price>1e14)return false;
  uint256 v=_value(qty,price);
  return v>=UNIT&&v<=QLP_MAX_TRADE&&activeNotional[qlp]+v<=QLP_MAX_OPEN&&available[qlp]>=QLP_RESERVE+v+_fee(v,2);
 }
 function _qlpMargin(uint256 qty,uint256 price) private returns(uint256 m){
  require(qlpCanOpen(qty,price),"QLP risk cap");uint256 f;(m,f)=_cost(qty,price,1,2);_debit(qlp,m+f);_collect(f);
 }
 function takeRfq(Rfq calldata q,bytes calldata priceSig,bytes calldata makerSig) external payable returns(uint256){
  require(q.kind==0&&q.trader==msg.sender&&q.refId==0&&q.remaining==0&&msg.value==LIQUIDATION_BOND,"RFQ market");
  require(q.buy?q.price<=q.limit:q.price>=q.limit,"slippage");_authorizeRfq(q,priceSig,makerSig);
  (uint256 m,uint256 f)=_cost(q.qty,q.price,q.leverage,5);_debit(q.trader,m+f);_collect(f);nativeEscrow+=msg.value;
  uint256 mm=_qlpMargin(q.qty,q.price);
  return q.buy?_newPosition(q.trader,qlp,q.market,q.qty,q.price,m,mm,msg.value,0,0,0):_newPosition(qlp,q.trader,q.market,q.qty,q.price,mm,m,0,msg.value,0,0);
 }
 function matchLimitRfq(Rfq calldata q,bytes calldata priceSig,bytes calldata makerSig) external returns(uint256){
  Order storage o=orders[q.refId];require(q.kind==1&&o.trader==q.trader&&o.market==q.market&&o.isBuy==q.buy&&o.leverage==q.leverage&&o.price==q.limit&&o.size==q.remaining,"RFQ limit");
  _active(o,q.price,q.qty);_authorizeRfq(q,priceSig,makerSig);uint256 mm=_qlpMargin(q.qty,q.price);
  (uint256 m,uint256 b)=_consume(q.refId,q.qty,q.price,msg.sender);
  return q.buy?_newPosition(q.trader,qlp,q.market,q.qty,q.price,m,mm,b,0,0,q.refId):_newPosition(qlp,q.trader,q.market,q.qty,q.price,mm,m,0,b,0,q.refId);
 }
 // A QLP counterparty agrees to close both legs. No replacement maker is needed,
 // including when the QLP has hit its new-position risk cap.
 function closeRfq(Rfq calldata q,bytes calldata priceSig,bytes calldata makerSig) external {
  Position storage p=positions[q.refId];bool buy=p.buyer==msg.sender;
  require(q.kind==2&&q.trader==msg.sender&&q.trader!=qlp&&!p.closed&&(buy||p.seller==msg.sender)&&((buy&&p.seller==qlp)||(!buy&&p.buyer==qlp)),"RFQ close owner");
  require(q.market==p.market&&q.buy==buy&&q.qty==p.size&&q.remaining==p.size&&q.leverage==0&&q.limit==q.price,"RFQ close terms");
  _authorizeRfq(q,priceSig,makerSig);(int256 raw,,,uint256 fee,bool bu,bool su)=riskAt(q.refId,q.price);require(!bu&&!su,"liquidation required");
  (uint256 bp,uint256 sp)=_payout(p,raw);require(bp>=fee&&sp>=fee,"close fee");bp-=fee;sp-=fee;
  _collect(fee*2);_archive(p,q.price,bp,sp,6);_credit(p.buyer,bp);_credit(p.seller,sp);_award(p.buyer,p.buyBond);_award(p.seller,p.sellBond);emit Settled(q.refId,6,q.price,0);
 }
}