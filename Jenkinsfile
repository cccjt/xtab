pipeline {
  agent none

  options {
    // 同一时间只允许一个发布任务，避免多个构建同时切换 current 软链
    disableConcurrentBuilds()
    timestamps()
  }

  parameters {
    string(name: 'REMOTE_HOST', defaultValue: 'deploy-host.invalid', description: '静态站部署服务器 SSH 主机')
    string(name: 'REMOTE_SSH_PORT', defaultValue: '2222', description: '静态站部署服务器 SSH 端口')
    string(name: 'REMOTE_PATH', defaultValue: '/datas/static/xtab', description: '静态站发布根目录，Nginx 指向其中的 current')
    string(name: 'REMOTE_CRED', defaultValue: 'xtab-remote-ssh', description: 'CODING/Jenkins 中保存 SSH 账号密码的凭据 ID')
  }

  stages {
    // 构建阶段：在 Node 22 容器内安装依赖、跑测试并产出静态网页版
    stage('构建网页版') {
      agent {
        docker {
          // 使用完整版 node:22（自带 git），保证 Jenkins 在容器内能完成 SCM 检出
          image 'node:22'
          // 容器内用 root 执行，避免 Jenkins 工作区挂载后的权限问题
          args '-u root'
        }
      }
      steps {
        sh '''
          set -e

          node -v
          npm -v

          # 版本与 package.json 的 packageManager 保持一致
          npm i -g pnpm@11.10.0
          pnpm -v

          pnpm install --frozen-lockfile
          pnpm test
          pnpm build

          # 只发布 dist 静态产物；打包后由部署阶段上传，避免逐文件 SFTP
          rm -f xtab-web.tar.gz
          tar -czf xtab-web.tar.gz -C dist .
        '''

        // 构建容器与部署节点的 workspace 不同，用 stash 把压缩包带到部署阶段
        stash name: 'xtab-web', includes: 'xtab-web.tar.gz'
      }
    }

    // 部署阶段：上传压缩包到 releases/<构建号>，再原子切换 current 软链
    stage('发布到 xtab.ycwlsoft.com') {
      agent any
      steps {
        // 取回构建阶段暂存的静态站压缩包
        unstash 'xtab-web'

        script {
          def remote = [:]
          remote.name = params.REMOTE_HOST
          remote.host = params.REMOTE_HOST
          remote.port = params.REMOTE_SSH_PORT.toInteger()
          // 首次连接不依赖本机 known_hosts，与官网流水线保持一致
          remote.allowAnyHosts = true

          withCredentials([
            usernamePassword(
              credentialsId: params.REMOTE_CRED,
              usernameVariable: 'REMOTE_USER',
              passwordVariable: 'REMOTE_PASSWORD'
            )
          ]) {
            remote.user = env.REMOTE_USER
            remote.password = env.REMOTE_PASSWORD

            def releaseDir = "${params.REMOTE_PATH}/releases/${env.BUILD_NUMBER}"

            // 创建本次构建的独立发布目录
            sshCommand(remote: remote, command: "mkdir -p ${releaseDir}", sudo: false)
            // 上传打包后的静态站文件
            sshPut(remote: remote, from: 'xtab-web.tar.gz', into: releaseDir)
            // 解压并切换 current 软链；旧版本目录保留，便于回滚
            sshCommand(
              remote: remote,
              command: """
                set -e
                cd ${releaseDir}
                tar -xzf xtab-web.tar.gz
                rm -f xtab-web.tar.gz
                ln -sfn ${releaseDir} ${params.REMOTE_PATH}/current
                ls -l ${params.REMOTE_PATH}/current
              """,
              sudo: false,
            )
          }

          echo "网页版已发布：https://xtab.ycwlsoft.com/"
        }
      }
    }
  }

  post {
    success {
      echo 'xTab 网页版构建与发布完成'
    }
    failure {
      echo 'xTab 网页版构建或发布失败，请检查构建日志与服务器目录权限'
    }
  }
}
