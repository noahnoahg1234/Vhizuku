--[[
	Hizuku for Roblox.

	Setup
	1. Game Settings > Security > turn on "Allow HTTP Requests".
	2. Put this in a ModuleScript named Hizuku inside ServerScriptService.
	   Never put it, or your key, anywhere players can read (ReplicatedStorage, LocalScripts).
	3. From a normal Script:

		local Hizuku = require(game.ServerScriptService.Hizuku)
		local ai = Hizuku.new("http://127.0.0.1:3000", "hzk_your_key")

		game.Players.PlayerAdded:Connect(function(player)
			local ok, reply = ai:Ask(player, "Welcome " .. player.Name .. " to the game!")
			print(ok, reply)
		end)

	127.0.0.1 only works while testing in Studio on the computer that runs Hizuku.
	A published game needs a public https:// address.
	In a published game, store the key as a secret: HttpService:GetSecret("hizuku").
]]

local HttpService = game:GetService("HttpService")

local Hizuku = {}
Hizuku.__index = Hizuku

function Hizuku.new(url, key)
	local self = setmetatable({}, Hizuku)
	self.url = (string.gsub(url, "/+$", ""))
	-- GetSecret returns a Secret, which cannot be joined with "..".
	self.auth = type(key) == "string" and ("Bearer " .. key) or key:AddPrefix("Bearer ")
	self.chats = {}
	return self
end

function Hizuku:_request(method, path, body)
	local ok, response = pcall(function()
		return HttpService:RequestAsync({
			Url = self.url .. path,
			Method = method,
			Headers = { ["Content-Type"] = "application/json", ["Authorization"] = self.auth },
			Body = body and HttpService:JSONEncode(body) or nil,
		})
	end)
	if not ok then
		return nil, tostring(response)
	end
	local decoded, data = pcall(function()
		return HttpService:JSONDecode(response.Body)
	end)
	if not decoded then
		return nil, "Hizuku sent an unreadable reply (" .. tostring(response.StatusCode) .. ")"
	end
	if not response.Success then
		return nil, data.error or ("HTTP " .. tostring(response.StatusCode))
	end
	return data
end

-- Asks Hizuku and waits for the answer. Returns true and the reply, or false and the problem.
-- player can be a Player, any id, or nil. Each player gets their own chat and private memory.
function Hizuku:Ask(player, message)
	local user = "server"
	if type(player) == "string" or type(player) == "number" then
		user = tostring(player)
	elseif player ~= nil then
		user = tostring(player.UserId)
	end

	local started, problem = self:_request("POST", "/v1/ask", {
		message = message,
		user = user,
		conversation_id = self.chats[user],
		revise = false,
	})
	if not started then
		return false, problem
	end

	-- Each check waits up to 20 seconds on Hizuku's side, so this uses few requests.
	local failures = 0
	while true do
		local job, why = self:_request("GET", "/v1/jobs/" .. started.job .. "?wait=20")
		if not job then
			failures = failures + 1
			if failures >= 3 then
				return false, why
			end
			task.wait(2)
		elseif job.status == "done" then
			self.chats[user] = job.conversation_id
			return true, job.text
		elseif job.status == "error" then
			return false, job.error
		end
	end
end

-- Forgets the current chat, so the next question starts a new one.
function Hizuku:Reset(player)
	local user = (type(player) == "string" or type(player) == "number") and tostring(player) or tostring(player.UserId)
	self.chats[user] = nil
end

-- Roblox requires text to be filtered before players see it. Returns the safe text, or nil if filtering failed.
function Hizuku.Filter(text, player)
	local ok, result = pcall(function()
		return game:GetService("TextService")
			:FilterStringAsync(text, player.UserId)
			:GetNonChatStringForUserAsync(player.UserId)
	end)
	return ok and result or nil
end

return Hizuku
