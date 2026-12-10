const assert = require("node:assert/strict");
const { ethers } = require("hardhat");

describe("QMS Test USDC Faucet", function () {
    it("funds Maker, permits one claim and supports clearing deposits", async function () {
        const [admin,maker,user,oracleSigner,matcher] =
            await ethers.getSigners();

        const token = await ethers.deployContract(
            "QMSTestUSDC",
            [maker.address]
        );

        await token.waitForDeployment();

        const u = n => ethers.parseUnits(String(n),6);

        assert.equal(await token.decimals(),6n);
        assert.equal(await token.symbol(),"tUSDC");

        assert.equal(
            await token.balanceOf(maker.address),
            u(1000000)
        );

        await token.connect(user).faucet();

        assert.equal(
            await token.balanceOf(user.address),
            u(10000)
        );

        const supplyBefore = await token.totalSupply();

        assert.equal(
            await token.claimed(user.address),
            true
        );

        await assert.rejects(
            async () => {
                const tx = await token.connect(user).faucet({
                    gasLimit: 200000
                });
                await tx.wait();
            },
            /already claimed|revert/i
        );

        assert.equal(
            await token.balanceOf(user.address),
            u(10000)
        );

        assert.equal(
            await token.totalSupply(),
            supplyBefore
        );

        // Verify another wallet can still claim.
        await token.connect(admin).faucet();

        assert.equal(
            await token.balanceOf(admin.address),
            u(10000)
        );

        const oracle = await ethers.deployContract(
            "PerpOracle",
            [oracleSigner.address]
        );

        await oracle.waitForDeployment();

        const clearing = await ethers.deployContract(
            "PerpClearing",
            [
                token.target,
                oracle.target,
                matcher.address
            ]
        );

        await clearing.waitForDeployment();

        await token.connect(user).approve(
            clearing.target,u(1000)
        );

        await clearing.connect(user).deposit(u(1000));

        assert.equal(
            await clearing.available(user.address),
            u(1000)
        );

        await clearing.connect(user).withdraw(u(100));

        assert.equal(
            await clearing.available(user.address),
            u(900)
        );
    });
});