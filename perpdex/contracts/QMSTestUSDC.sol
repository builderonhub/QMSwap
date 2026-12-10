// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

contract QMSTestUSDC {
    string public constant name = "QMS Test USDC";
    string public constant symbol = "tUSDC";
    uint8 public constant decimals = 6;

    uint256 public constant FAUCET_AMOUNT = 10000 * 1e6;
    uint256 public constant MAKER_AMOUNT = 1000000 * 1e6;

    uint256 public totalSupply;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256))
        public allowance;
    mapping(address => bool) public claimed;

    event Transfer(
        address indexed from,
        address indexed to,
        uint256 value
    );

    event Approval(
        address indexed owner,
        address indexed spender,
        uint256 value
    );

    event FaucetClaimed(
        address indexed account,
        uint256 amount
    );

    constructor(address maker) {
        require(
            block.chainid == 19480 ||
            block.chainid == 31337,
            "testnet only"
        );

        require(maker != address(0), "maker");
        _mint(maker, MAKER_AMOUNT);
    }

    function faucet() external {
        require(!claimed[msg.sender], "already claimed");

        claimed[msg.sender] = true;

        _mint(msg.sender, FAUCET_AMOUNT);

        emit FaucetClaimed(
            msg.sender,
            FAUCET_AMOUNT
        );
    }

    function _mint(address to, uint256 amount) private {
        totalSupply += amount;
        balanceOf[to] += amount;

        emit Transfer(address(0),to,amount);
    }

    function approve(
        address spender,
        uint256 amount
    ) external returns(bool) {
        allowance[msg.sender][spender] = amount;

        emit Approval(msg.sender,spender,amount);

        return true;
    }

    function transfer(
        address to,
        uint256 amount
    ) external returns(bool) {
        _transfer(msg.sender,to,amount);

        return true;
    }

    function transferFrom(
        address from,
        address to,
        uint256 amount
    ) external returns(bool) {
        uint256 permitted = allowance[from][msg.sender];

        require(permitted >= amount, "allowance");

        if(permitted != type(uint256).max) {
            allowance[from][msg.sender] =
                permitted - amount;

            emit Approval(
                from,
                msg.sender,
                permitted - amount
            );
        }

        _transfer(from,to,amount);

        return true;
    }

    function _transfer(
        address from,
        address to,
        uint256 amount
    ) private {
        require(to != address(0), "recipient");
        require(balanceOf[from] >= amount, "balance");

        balanceOf[from] -= amount;
        balanceOf[to] += amount;

        emit Transfer(from,to,amount);
    }
}