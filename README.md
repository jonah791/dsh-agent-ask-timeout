# dsh-agent-ask-timeout

给宿主的 ask_user_question 补「长时间无回答即跳过」：挂在 user-questions/request 公开 waterfall 上，race(人类回答, 超时)，超时抛出语义清晰的错误让 agent 继续——不改宿主 packages/ 一个字节
