// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

// QMS testnet P0 candidate. All internal cash values use 12 decimal places;
// ERC20 transfers use 6 decimals. Settlement uses a segregated pool per market.
contract QMSNetTestUSDC {
    string public constant name="QMS Net Test USDC";
    string public constant symbol="tUSDC";
    uint8 public constant decimals=6;
    mapping(address=>uint256) public balanceOf;
    mapping(address=>mapping(address=>uint256)) public allowance;
    mapping(address=>bool) public claimed;
    uint256 public totalSupply;
    event Transfer(address indexed from,address indexed to,uint256 amount);
    event Approval(address indexed owner,address indexed spender,uint256 amount);
    constructor(uint256 seed){require(block.chainid==31337||block.chainid==19480,"testnet only");totalSupply=seed;balanceOf[msg.sender]=seed;emit Transfer(address(0),msg.sender,seed);}
    function faucet() external {require(!claimed[msg.sender],"claimed");claimed[msg.sender]=true;balanceOf[msg.sender]+=10000e6;totalSupply+=10000e6;emit Transfer(address(0),msg.sender,10000e6);}
    function approve(address a,uint256 n) external returns(bool){allowance[msg.sender][a]=n;emit Approval(msg.sender,a,n);return true;}
    function transfer(address a,uint256 n) external returns(bool){_move(msg.sender,a,n);return true;}
    function transferFrom(address f,address a,uint256 n) external returns(bool){require(allowance[f][msg.sender]>=n,"allowance");allowance[f][msg.sender]-=n;_move(f,a,n);return true;}
    function _move(address f,address a,uint256 n) private {require(a!=address(0)&&balanceOf[f]>=n,"balance");balanceOf[f]-=n;balanceOf[a]+=n;emit Transfer(f,a,n);}
}

contract QMSNetClearing {
    // Compact revert selectors; conditions unchanged.
    error ErrMMReserve();
    error ErrAggregateLeverage();
    error ErrAvailable();
    error ErrDeposit();
    error ErrEmptyPosition();
    error ErrExecutionEscrow();
    error ErrExposure();
    error ErrFundingResidual();
    error ErrInactiveOrder();
    error ErrInsolventClose();
    error ErrLeverage();
    error ErrLimitCapacity();
    error ErrLiquidationTarget();
    error ErrMaintenance();
    error ErrMaker();
    error ErrMarkBand();
    error ErrMarkConflict();
    error ErrMarket();
    error ErrMarketAccounting();
    error ErrMarketInsolvency();
    error ErrNativeTransfer();
    error ErrNoCredit();
    error ErrNoInsolvency();
    error ErrNoProtection();
    error ErrOrder();
    error ErrOrderLimit();
    error ErrOverfill();
    error ErrParticipantLimit();
    error ErrPoolResidual();
    error ErrPricePriority();
    error ErrPriceSize();
    error ErrProtection();
    error ErrRequest();
    error ErrRoles();
    error ErrSettlementLiquidity();
    error ErrSlippage();
    error ErrTakerOrder();
    error ErrTestnetOnly();
    error ErrTransfer();
    error ErrTriggerOrder();
    error ErrWithdraw();

    uint256 public constant U=1e6;
    uint256 public constant CASH=1e12;
    uint256 public constant MM_SEED=1_000_000*CASH;
    uint256 public constant MM_FLOOR=800_000*CASH;
    uint256 public constant MM_CAP=200_000*CASH;
    uint256 public constant MM_MARKET_CAP=100_000*CASH;
    uint256 public constant MAX_ACCOUNT=1_000_000*CASH;
    uint256 public constant MAX_ACTIVE_ORDERS=128;
    uint256 public constant MAX_PARTICIPANTS=48;
    uint256 public constant MAX_FILLS=16;
    uint256 private constant HALF_N=0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;
    QMSNetTestUSDC public immutable collateral;
    address public immutable matcher;
    address public immutable mm;
    address public immutable treasury;
    mapping(address=>uint256) public available;
    uint256 public totalAvailable;
    uint256 public totalReserved;
    uint256 public feeBalance;
    uint256[2] public pool;
    uint256[2] public lastMark;
    uint256[2] public lastObserved;
    uint256[2] public marketEpoch;
    mapping(address=>uint256) public nonce;
    struct Position {int256 size;uint256 cost;uint256 margin;}
    mapping(address=>mapping(uint8=>Position)) public positions;
    address[][2] private participants;
    mapping(uint8=>mapping(address=>uint256)) private participantIndex;
    struct Order {address trader;uint8 market;bool buy;bool reduceOnly;uint8 leverage;uint256 limit;uint256 cap;uint256 remaining;uint256 reserved;uint256 expiry;uint256 revision;uint256 epoch;}
    mapping(uint256=>Order) public orders;
    uint256 public orderCount;
    uint256[][2] private active;
    mapping(uint256=>uint256) private activeIndex;
    mapping(address=>uint256) public pendingNotional;
    // Optional native execution escrow. Never mixes with tUSDC collateral.
    uint256 public constant MAX_EXECUTION_ESCROW=0.01 ether;
    mapping(uint256=>uint256) public executionEscrow;
    mapping(address=>uint256) public executionCredit;
    uint256 public nativeLiability;
    event ExecutionCredit(address indexed recipient,uint256 amount);
    event Liquidated(address indexed trader,uint8 indexed market,uint256 mark,uint256 qty);
    // P2 testnet funding: volume-weighted premium of actual fills versus their signed marks.
    // Rate in ppm per hour; capped at 500 ppm (0.05%). No missed-hour catch-up.
    uint256[2] public lastFundingHour;
    int256[2] public lastFundingRate;
    uint256[2] public premiumHour;
    int256[2] public premiumNumerator;
    uint256[2] public premiumDenominator;
    mapping(address=>mapping(uint8=>int256)) public fundingTotal;
    event FundingSettled(uint8 indexed market,uint256 indexed hour,int256 rate,uint256 mark,uint256 total);
    struct Protection {uint256 tp;uint256 sl;bool long;uint256 escrow;}
    mapping(address=>mapping(uint8=>Protection)) public protections;
    event ProtectionSet(address indexed trader,uint8 indexed market,uint256 tp,uint256 sl,uint256 escrow);
    event ProtectionCleared(address indexed trader,uint8 indexed market);
    event ProtectionExecuted(address indexed trader,uint8 indexed market,uint256 mark);
    function _clearProtection(address a,uint8 m,address recipient) private {
        uint256 n=protections[a][m].escrow;
        if(n!=0){executionCredit[recipient]+=n;emit ExecutionCredit(recipient,n);}
        if(protections[a][m].tp!=0||protections[a][m].sl!=0){delete protections[a][m];emit ProtectionCleared(a,m);}
    }
    function setProtection(uint8 m,uint256 tp,uint256 sl) external payable {
        {if(!(m<2&&msg.sender!=mm&&(tp!=0||sl!=0)&&tp<=1e14&&sl<=1e14))revert ErrProtection();}
        Position storage p=positions[msg.sender][m];{if(!(p.size!=0))revert ErrEmptyPosition();}
        {if(!(tp==0||sl==0||(p.size>0?tp>sl:tp<sl)))revert ErrTriggerOrder();}
        {if(!(msg.value>0&&msg.value<=MAX_EXECUTION_ESCROW))revert ErrExecutionEscrow();}
        _clearProtection(msg.sender,m,msg.sender);nonce[msg.sender]++;
        protections[msg.sender][m]=Protection(tp,sl,p.size>0,msg.value);nativeLiability+=msg.value;
        emit ProtectionSet(msg.sender,m,tp,sl,msg.value);
    }
    function cancelProtection(uint8 m) external {
        {if(!(m<2&&(protections[msg.sender][m].tp!=0||protections[msg.sender][m].sl!=0)))revert ErrNoProtection();}
        nonce[msg.sender]++;_clearProtection(msg.sender,m,msg.sender);
    }
    function protectionTriggered(address a,uint8 m,uint256 mark) public view returns(bool){
        Protection storage t=protections[a][m];Position storage p=positions[a][m];
        if(mark==0||p.size==0||(p.size>0)!=t.long)return false;
        return t.long?((t.tp!=0&&mark>=t.tp)||(t.sl!=0&&mark<=t.sl)):((t.tp!=0&&mark<=t.tp)||(t.sl!=0&&mark>=t.sl));
    }
    function _fundingRate(uint8 m,uint256 mark) private view returns(int256 rate){
        uint256 hour=block.timestamp/3600;
        uint256 sampleHour=hour>lastFundingHour[m]?hour-1:hour;
        if(mark==0||mark>1e14||premiumHour[m]!=sampleHour||premiumDenominator[m]==0||participants[m].length==0)return 0;
        rate=premiumNumerator[m]*1_000_000/int256(premiumDenominator[m]);
        if(rate>500)rate=500;if(rate< -500)rate= -500;
        // Limit rate uniformly to payer's maintenance and margin headroom.
        // Never debit free collateral or trigger insolvency through funding.
        for(uint256 i=0;i<participants[m].length;i++){
            address a=participants[m][i];Position storage p=positions[a][m];uint256 n=_abs(p.size)*mark;
            int256 head=equity(a,m,mark)-int256(_fee(n,55));if(head<=0)return 0;
            if(rate!=0&&(p.size>0)==(rate>0)){
                uint256 room=_min(p.margin==0?0:p.margin-1,uint256(head-1));
                if(room*1_000_000/n<_abs(rate))rate=rate>0?int256(room*1_000_000/n):-int256(room*1_000_000/n);
            }
        }
    }
    function fundingPreview(uint8 m,uint256 mark) external view returns(int256 rate,bool due){
        {if(!(m<2))revert ErrMarket();}due=block.timestamp/3600>lastFundingHour[m];rate=due&&block.timestamp%3600>300?int256(0):_fundingRate(m,mark);
    }
    function _recordPremium(uint8 m,uint256 q,uint256 price,uint256 mark) private {
        uint256 hour=block.timestamp/3600;
        if(premiumHour[m]!=hour){premiumHour[m]=hour;premiumNumerator[m]=0;premiumDenominator[m]=0;}
        premiumNumerator[m]+=int256(q*price)-int256(q*mark);premiumDenominator[m]+=q*mark;
    }
    function _settleFunding(uint8 m,uint256 mark) private {
        uint256 hour=block.timestamp/3600;if(hour<=lastFundingHour[m])return;
        // If the service missed the first five minutes, skip this hour instead of
        // charging new positions retroactively. Trades always remain possible.
        int256 rate=block.timestamp%3600<=300?_fundingRate(m,mark):int256(0);
        lastFundingHour[m]=hour;lastFundingRate[m]=rate;uint256 paid;uint256 receiverSize;
        if(rate!=0){
            for(uint256 i=0;i<participants[m].length;i++){
                address a=participants[m][i];Position storage p=positions[a][m];
                if((p.size>0)==(rate>0)){
                    uint256 amount=_abs(p.size)*mark*_abs(rate)/1_000_000;
                    p.margin-=amount;fundingTotal[a][m]-=int256(amount);paid+=amount;
                }else receiverSize+=_abs(p.size);
            }
            uint256 remaining=paid;
            for(uint256 i=0;i<participants[m].length;i++){
                address a=participants[m][i];Position storage p=positions[a][m];if((p.size>0)==(rate>0))continue;
                uint256 q=_abs(p.size);uint256 amount=q==receiverSize?remaining:remaining*q/receiverSize;
                p.margin+=amount;fundingTotal[a][m]+=int256(amount);remaining-=amount;receiverSize-=q;
            }
            {if(!(remaining==0))revert ErrFundingResidual();}
        }
        emit FundingSettled(m,hour,rate,mark,paid);
    }
    function settleFunding(uint8 m,uint256 mark,uint256 observed,uint256 expiry,bytes calldata sig) external {
        require(m<2&&block.timestamp/3600>lastFundingHour[m],"funding hour");
        _verify(markDigest(m,mark,observed,expiry),sig,matcher);_mark(m,mark,observed,expiry);_settleFunding(m,mark);
    }
    function claimExecutionCredit() external {
        uint256 n=executionCredit[msg.sender];{if(!(n>0))revert ErrNoCredit();}
        executionCredit[msg.sender]=0;nativeLiability-=n;
        (bool ok,)=payable(msg.sender).call{value:n}("");{if(!(ok))revert ErrNativeTransfer();}
    }
    function _finishEscrow(uint256 id,address recipient) private {
        uint256 n=executionEscrow[id];if(n==0)return;
        delete executionEscrow[id];executionCredit[recipient]+=n;emit ExecutionCredit(recipient,n);
    }
    // A signed plan is exact: signer binds market, side, trader, nonce, epoch,
    // mark, expiry and each fill. id=0 refers to an off-chain MM quote.
    struct Request {address trader;uint8 market;bool buy;bool reduceOnly;uint8 leverage;uint256 qty;uint256 limit;uint256 orderId;uint256 revision;uint256 epoch;uint256 mark;uint256 observed;uint256 expiry;}
    struct Fill {uint256 id;uint256 revision;uint256 qty;uint256 price;}
    event OrderPlaced(uint256 indexed id,address indexed trader,uint8 indexed market,uint256 qty,uint256 price);
    event OrderCancelled(uint256 indexed id);
    event Trade(address indexed trader,address indexed maker,uint8 indexed market,bool buy,uint256 qty,uint256 price,uint256 takerFee,uint256 makerFee,int256 traderRealized,int256 makerRealized);
    event EmergencySettlement(uint8 indexed market,uint256 mark,uint256 deficit);
    constructor(address matcher_,address mm_,address treasury_){{if(!(block.chainid==31337||block.chainid==19480))revert ErrTestnetOnly();}{if(!(matcher_!=address(0)&&mm_!=address(0)&&treasury_!=address(0)&&matcher_!=mm_&&matcher_!=treasury_&&mm_!=treasury_))revert ErrRoles();}matcher=matcher_;mm=mm_;treasury=treasury_;collateral=new QMSNetTestUSDC(MM_SEED/U);_credit(mm_,MM_SEED);lastFundingHour[0]=block.timestamp/3600;lastFundingHour[1]=block.timestamp/3600;}
    function accountedCash() external view returns(uint256){return totalAvailable+totalReserved+feeBalance+pool[0]+pool[1];}
    function activeOrders(uint8 m) external view returns(uint256[] memory){return active[m];}
    function activeParticipants(uint8 m) external view returns(address[] memory){return participants[m];}
    function deposit(uint256 n) external {{if(!(n>0&&collateral.transferFrom(msg.sender,address(this),n)))revert ErrDeposit();}_credit(msg.sender,n*U);}
    function withdraw(uint256 n) external {{if(!(n>0&&msg.sender!=mm))revert ErrWithdraw();}_debit(msg.sender,n*U);{if(!(collateral.transfer(msg.sender,n)))revert ErrTransfer();}}
    function withdrawFees(uint256 n) external {require(msg.sender==treasury&&n>0&&n*U<=feeBalance,"treasury");feeBalance-=n*U;{if(!(collateral.transfer(treasury,n)))revert ErrTransfer();}}
    function _credit(address a,uint256 n) private {available[a]+=n;totalAvailable+=n;}
    function _debit(address a,uint256 n) private {{if(!(available[a]>=n))revert ErrAvailable();}available[a]-=n;totalAvailable-=n;}
    function _abs(int256 n) private pure returns(uint256){return uint256(n<0?-n:n);}
    function _min(uint256 a,uint256 b) private pure returns(uint256){return a<b?a:b;}
    function _ceil(uint256 a,uint256 b) private pure returns(uint256){return (a+b-1)/b;}
    function _fee(uint256 n,uint256 b) private pure returns(uint256){return _ceil(n*b,10000);}
    function _value(uint256 q,uint256 p) private pure returns(uint256){{if(!(q>0&&q<=1e13&&p>0&&p<=1e14))revert ErrPriceSize();}return q*p;}
    function maxLeverage(uint256 n) public pure returns(uint256){return n>MAX_ACCOUNT?0:n>500_000*CASH?25:n>100_000*CASH?50:100;}
    function _side(Position storage p,bool buy,uint256 q) private view {require(p.size!=0&&(p.size>0)!=buy&&q<=_abs(p.size),"reduce only");}
    function _pnl(Position storage p,uint256 mark) private view returns(int256){return p.size>0?int256(_abs(p.size)*mark)-int256(p.cost):p.size<0?int256(p.cost)-int256(_abs(p.size)*mark):int256(0);}
    function equity(address a,uint8 m,uint256 mark) public view returns(int256){Position storage p=positions[a][m];return int256(p.margin)+_pnl(p,mark);}
    function _exposure(address a) private view returns(uint256){return positions[a][0].cost+positions[a][1].cost+pendingNotional[a];}
    function _reserve(Order storage o) private view returns(uint256){uint256 n=o.remaining*o.cap;return (o.reduceOnly?0:_ceil(n,o.leverage))+_fee(n,5);}
    function placeLimit(uint8 m,bool buy,bool reduceOnly,uint8 lev,uint256 q,uint256 limit,uint256 cap,uint256 expiry) external payable returns(uint256 id){
        {if(!(msg.sender!=mm&&m<2&&lev>0&&lev<=100&&expiry>block.timestamp&&expiry<=block.timestamp+7 days))revert ErrOrder();}
        {if(!(cap>=limit&&_value(q,cap)>=CASH&&limit>0&&active[m].length<MAX_ACTIVE_ORDERS))revert ErrLimitCapacity();}
        if(reduceOnly)_side(positions[msg.sender][m],buy,q);else {if(!(lev<=maxLeverage(_exposure(msg.sender)+q*cap)))revert ErrExposure();}
        {if(!(msg.value<=MAX_EXECUTION_ESCROW))revert ErrExecutionEscrow();}id=++orderCount;executionEscrow[id]=msg.value;nativeLiability+=msg.value;Order storage o=orders[id];o.trader=msg.sender;o.market=m;o.buy=buy;o.reduceOnly=reduceOnly;o.leverage=lev;o.limit=limit;o.cap=cap;o.remaining=q;o.expiry=expiry;o.epoch=marketEpoch[m];
        o.reserved=_reserve(o);_debit(msg.sender,o.reserved);totalReserved+=o.reserved;if(!reduceOnly)pendingNotional[msg.sender]+=q*cap;
        active[m].push(id);activeIndex[id]=active[m].length;emit OrderPlaced(id,msg.sender,m,q,limit);
    }
    function _removeOrder(uint256 id,uint8 m) private {uint256 i=activeIndex[id]-1;uint256 last=active[m][active[m].length-1];active[m][i]=last;activeIndex[last]=i+1;active[m].pop();delete activeIndex[id];}
    function cancelLimit(uint256 id) external {Order storage o=orders[id];require(o.remaining>0&&(msg.sender==o.trader||block.timestamp>=o.expiry||o.epoch!=marketEpoch[o.market]),"cancel");_cancel(id,o);_finishEscrow(id,msg.sender);}
    function _cancel(uint256 id,Order storage o) private {if(!o.reduceOnly)pendingNotional[o.trader]-=o.remaining*o.cap;totalReserved-=o.reserved;_credit(o.trader,o.reserved);o.remaining=0;o.reserved=0;o.revision++;_removeOrder(id,o.market);emit OrderCancelled(id);}
    function _consume(uint256 id,Order storage o,uint256 q,uint256 price) private {{if(!(o.remaining>=q&&q>0&&o.expiry>block.timestamp&&o.epoch==marketEpoch[o.market]))revert ErrInactiveOrder();}{if(!(price<=o.cap&&(o.buy?price<=o.limit:price>=o.limit)))revert ErrOrderLimit();}if(!o.reduceOnly)pendingNotional[o.trader]-=q*o.cap;uint256 old=o.reserved;o.remaining-=q;o.reserved=o.remaining==0?0:_reserve(o);uint256 refund=old-o.reserved;totalReserved-=refund;_credit(o.trader,refund);o.revision++;if(o.remaining==0)_removeOrder(id,o.market);}
    function digest(Request calldata r,Fill[] calldata fills) public view returns(bytes32){return keccak256(abi.encode("QMS_NET_P0",block.chainid,address(this),r,fills));}
    function markDigest(uint8 m,uint256 mark,uint256 observed,uint256 expiry) public view returns(bytes32){return keccak256(abi.encode("QMS_NET_MARK_P0",block.chainid,address(this),m,marketEpoch[m],mark,observed,expiry));}
    function _verify(bytes32 h,bytes calldata sig,address expected) private pure {require(sig.length==65,"signature length");bytes32 r=bytes32(sig[:32]);bytes32 s=bytes32(sig[32:64]);uint8 v=uint8(sig[64]);require(uint256(s)<=HALF_N&&(v==27||v==28)&&ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32",h)),v,r,s)==expected,"signature");}
    function _mark(uint8 m,uint256 p,uint256 observed,uint256 expiry) private {require(m<2&&p>0&&p<=1e14&&observed<=block.timestamp&&block.timestamp-observed<=60&&expiry>=block.timestamp&&expiry<=observed+90&&observed>=lastObserved[m],"stale mark");if(observed==lastObserved[m]&&lastObserved[m]!=0){if(!(p==lastMark[m]))revert ErrMarkConflict();}lastMark[m]=p;lastObserved[m]=observed;}
    function publishMark(uint8 m,uint256 mark,uint256 observed,uint256 expiry,bytes calldata sig) external { _verify(markDigest(m,mark,observed,expiry),sig,matcher);_mark(m,mark,observed,expiry); }
    function _track(address a,uint8 m,bool add) private {uint256 index=participantIndex[m][a];if(add&&index==0){{if(!(participants[m].length<MAX_PARTICIPANTS))revert ErrParticipantLimit();}participants[m].push(a);participantIndex[m][a]=participants[m].length;}else if(!add&&index!=0){uint256 i=index-1;address last=participants[m][participants[m].length-1];participants[m][i]=last;participantIndex[m][last]=i+1;participants[m].pop();delete participantIndex[m][a];}}
    // Cash movement into/out of the market pool is deferred until both sides
    // are applied; realized profit is funded by the same pool, not by Treasury.
    function _update(address a,uint8 m,bool buy,bool ro,uint8 lev,uint256 q,uint256 price,uint256 feeBps,uint256 mark) private returns(int256 poolDelta,int256 realized,uint256 fee){
        Position storage p=positions[a][m];if(ro)_side(p,buy,q);uint256 left=q;
        if(p.size!=0&&(p.size>0)!=buy){uint256 old=_abs(p.size);uint256 close=_min(old,left);uint256 cost=close==old?p.cost:p.cost*close/old;uint256 margin=close==old?p.margin:p.margin*close/old;realized=p.size>0?int256(close*price)-int256(cost):int256(cost)-int256(close*price);int256 payout=int256(margin)+realized;{if(!(payout>=0))revert ErrInsolventClose();}_credit(a,uint256(payout));poolDelta-=payout;p.size+=buy?int256(close):-int256(close);p.cost-=cost;p.margin-=margin;left-=close;if(p.size==0)_clearProtection(a,m,a);}
        if(left>0){require(!ro,"reduce only");uint256 n=left*price;{if(!(lev>0&&lev<=100))revert ErrLeverage();}uint256 margin=_ceil(n,lev);_debit(a,margin);poolDelta+=int256(margin);p.size+=buy?int256(left):-int256(left);p.cost+=n;p.margin+=margin;uint256 max=maxLeverage(_exposure(a));{if(!(max>0&&p.margin>=_ceil(p.cost,max)))revert ErrAggregateLeverage();}}
        fee=_fee(q*price,feeBps);_debit(a,fee);feeBalance+=fee;_track(a,m,p.size!=0);
        if(p.size!=0){uint256 maint=_fee(_abs(p.size)*mark,55);{if(!(equity(a,m,mark)>int256(maint)))revert ErrMaintenance();}}
    }
    function _checkMarket(uint8 m,uint256 mark) private view {int256 sum;int256 net;for(uint256 i=0;i<participants[m].length;i++){address a=participants[m][i];int256 e=equity(a,m,mark);{if(!(e>=0))revert ErrMarketInsolvency();}sum+=e;net+=positions[a][m].size;}{if(!(net==0&&sum==int256(pool[m])))revert ErrMarketAccounting();}}
    function _mmRisk(uint8 m,uint256 mark,int256 beforePosition) private view {
        int256 afterPosition=positions[mm][m].size;uint256 afterSize=_abs(afterPosition);if(afterSize==0||(beforePosition!=0&&(afterPosition>0)==(beforePosition>0)&&afterSize<=_abs(beforePosition)))return;
        uint8 other=1-m;uint256 otherMark=lastMark[other];uint256 marketValue=afterSize*mark;if(marketValue<positions[mm][m].cost)marketValue=positions[mm][m].cost;uint256 otherValue=_abs(positions[mm][other].size)*otherMark;if(otherValue<positions[mm][other].cost)otherValue=positions[mm][other].cost;
        require(marketValue<=MM_MARKET_CAP&&marketValue+otherValue<=MM_CAP,"MM exposure");
        // Protected cash floor is fixed, not a percentage of the shrinking balance.
        {if(!(available[mm]>=MM_FLOOR))revert ErrMMReserve();}
    }
    function execute(Request calldata r,Fill[] calldata fills,bytes calldata sig,bytes calldata mmSig) external {
        this.executeCore(r,fills,sig,mmSig,false,msg.sender);
    }
    function executeProtection(Request calldata r,Fill[] calldata fills,bytes calldata sig,bytes calldata mmSig) external {
        require(r.market<2&&r.orderId==0&&r.reduceOnly&&r.qty==_abs(positions[r.trader][r.market].size)&&protectionTriggered(r.trader,r.market,r.mark),"protection trigger");
        {if(!(protections[r.trader][r.market].escrow>0))revert ErrExecutionEscrow();}
        _clearProtection(r.trader,r.market,msg.sender);
        this.executeCore(r,fills,sig,mmSig,true,msg.sender);emit ProtectionExecuted(r.trader,r.market,r.mark);
    }
    function executeCore(Request calldata r,Fill[] calldata fills,bytes calldata sig,bytes calldata mmSig,bool trigger,address actor) external {
        require(msg.sender==address(this),"internal only");
        {if(!(r.market<2&&r.trader!=address(0)&&r.trader!=mm&&r.qty>0&&fills.length>0&&fills.length<=MAX_FILLS&&r.epoch==marketEpoch[r.market]))revert ErrRequest();}
        _mark(r.market,r.mark,r.observed,r.expiry);_verify(digest(r,fills),sig,matcher);_settleFunding(r.market,r.mark);
        if(r.orderId==0){require((trigger||actor==r.trader)&&nonce[r.trader]==r.revision,"nonce/owner");nonce[r.trader]++;}else{Order storage o=orders[r.orderId];{if(!(o.trader==r.trader&&o.market==r.market&&o.buy==r.buy&&o.reduceOnly==r.reduceOnly&&o.leverage==r.leverage&&o.limit==r.limit&&o.revision==r.revision&&o.remaining>=r.qty))revert ErrTakerOrder();}}
        uint256 done;bool mmVerified;
        for(uint256 i=0;i<fills.length;i++){
            Fill calldata f=fills[i];_value(f.qty,f.price);{if(!(r.buy?f.price<=r.limit:f.price>=r.limit))revert ErrSlippage();}{if(!(f.price*10000>=r.mark*9950&&f.price*10000<=r.mark*10050))revert ErrMarkBand();}
            if(i>0){if(!(r.buy?f.price>=fills[i-1].price:f.price<=fills[i-1].price))revert ErrPricePriority();}
            if(r.orderId!=0){_consume(r.orderId,orders[r.orderId],f.qty,f.price);if(orders[r.orderId].remaining==0)_finishEscrow(r.orderId,actor);}
            int256 mmBefore=positions[mm][r.market].size;address maker;uint8 lev;bool ro;
            if(f.id==0){if(!mmVerified){_verify(digest(r,fills),mmSig,mm);mmVerified=true;}maker=mm;lev=1;}else{Order storage o=orders[f.id];{if(!(o.trader!=r.trader&&o.trader!=mm&&o.market==r.market&&o.buy!=r.buy&&o.revision==f.revision&&o.limit==f.price&&(r.orderId==0||f.id<r.orderId)))revert ErrMaker();}maker=o.trader;lev=o.leverage;ro=o.reduceOnly;_consume(f.id,o,f.qty,f.price);if(o.remaining==0)_finishEscrow(f.id,o.trader);}
            (int256 da,int256 ra,uint256 fa)=_update(r.trader,r.market,r.buy,r.reduceOnly,r.leverage,f.qty,f.price,5,r.mark);
            (int256 db,int256 rb,uint256 fb)=_update(maker,r.market,!r.buy,ro,lev,f.qty,f.price,2,r.mark);
            int256 next=int256(pool[r.market])+da+db;{if(!(next>=0))revert ErrSettlementLiquidity();}pool[r.market]=uint256(next);if(maker==mm)_mmRisk(r.market,r.mark,mmBefore);done+=f.qty;{if(!(done<=r.qty))revert ErrOverfill();}_recordPremium(r.market,f.qty,f.price,r.mark);emit Trade(r.trader,maker,r.market,r.buy,f.qty,f.price,fa,fb,ra,rb);
        }
        require(done==r.qty,"FOK plan");_checkMarket(r.market,r.mark);
    }
    // Ordinary liquidation at an authenticated mark: transfer the entire
    // distressed position to the independently funded MM. No Treasury subsidy.
    // Dual signatures authorize the precise target; MM risk limits still apply.
    function liquidationDigest(address a,uint8 m,uint256 mark,uint256 observed,uint256 expiry) public view returns(bytes32){
        return keccak256(abi.encode("QMS_NET_LIQ_P1",block.chainid,address(this),a,m,marketEpoch[m],positions[a][m].size,positions[a][m].cost,positions[a][m].margin,mark,observed,expiry));
    }
    function liquidationState(address a,uint8 m,uint256 mark) external view returns(bool unsafe,bool insolvent){
        Position storage p=positions[a][m];if(p.size==0)return(false,false);
        int256 e=equity(a,m,mark);return(e<=int256(_fee(_abs(p.size)*mark,55)),e<0);
    }
    function liquidate(address a,uint8 m,uint256 mark,uint256 observed,uint256 expiry,bytes calldata sig,bytes calldata mmSig) external {
        {if(!(m<2&&a!=mm&&a!=address(0)))revert ErrLiquidationTarget();}
        bytes32 h=liquidationDigest(a,m,mark,observed,expiry);_verify(h,sig,matcher);_verify(h,mmSig,mm);_mark(m,mark,observed,expiry);
        _settleFunding(m,mark);Position storage p=positions[a][m];uint256 qty=_abs(p.size);{if(!(qty>0))revert ErrEmptyPosition();}
        int256 e=equity(a,m,mark);require(e>=0&&e<=int256(_fee(qty*mark,55)),"not liquidatable");
        bool buy=p.size<0;int256 beforeMM=positions[mm][m].size;
        (int256 da,,)=_update(a,m,buy,true,1,qty,mark,0,mark);
        (int256 db,,)=_update(mm,m,!buy,false,1,qty,mark,0,mark);
        int256 next=int256(pool[m])+da+db;{if(!(next>=0))revert ErrSettlementLiquidity();}pool[m]=uint256(next);
        _mmRisk(m,mark,beforeMM);_checkMarket(m,mark);emit Liquidated(a,m,mark,qty);
    }
    // Emergency only, not normal liquidation. For a price gap causing negative
    // equity, settle this market pro rata from its actual collateral. No treasury
    // or other-market subsidy, no negative cash. Old limits become cancellable.
    function emergencySettle(uint8 m,uint256 mark,uint256 observed,uint256 expiry,bytes calldata sig) external {
        _verify(markDigest(m,mark,observed,expiry),sig,matcher);_mark(m,mark,observed,expiry);
        uint256 positives;uint256 negatives;uint256 n=participants[m].length;for(uint256 i=0;i<n;i++){int256 e=equity(participants[m][i],m,mark);if(e<0)negatives+=uint256(-e);else positives+=uint256(e);}
        {if(!(negatives>0&&positives==pool[m]+negatives))revert ErrNoInsolvency();}uint256 remaining=pool[m];uint256 remainingPositive=positives;
        while(participants[m].length>0){address a=participants[m][participants[m].length-1];int256 e=equity(a,m,mark);if(e>0){uint256 pay=uint256(e)==remainingPositive?remaining:remaining*uint256(e)/remainingPositive;remaining-=pay;remainingPositive-=uint256(e);_credit(a,pay);}_clearProtection(a,m,a);delete positions[a][m];_track(a,m,false);}
        {if(!(remaining==0))revert ErrPoolResidual();}pool[m]=0;marketEpoch[m]++;emit EmergencySettlement(m,mark,negatives);
    }
}
